import type {
  ComputerRect,
  ComputerSomMark,
  ComputerUiNode,
  ComputerUiTreeSnapshot,
} from "@agy-desktop/shared";

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

/** High-contrast colorblind-friendly palette for Set-of-Marks bounding boxes & badges. */
const SOM_PALETTE: readonly RgbColor[] = [
  { r: 229, g: 57, b: 53 }, // Crimson Red
  { r: 30, g: 136, b: 229 }, // Vivid Blue
  { r: 46, g: 125, b: 50 }, // Forest Green
  { r: 142, g: 36, b: 170 }, // Deep Purple
  { r: 239, g: 108, b: 0 }, // Deep Amber
  { r: 0, g: 131, b: 143 }, // Teal Cyan
];

const INTERACTIVE_CONTROL_TYPES = new Set([
  "button",
  "edit",
  "combobox",
  "checkbox",
  "radiobutton",
  "tabitem",
  "menuitem",
  "hyperlink",
  "listitem",
  "splitbutton",
  "treeitem",
  "slider",
  "dataitem",
]);

/**
 * Crisp 5x7 monochrome bitmap glyphs for SoM badge labels (`u1`, `u24`, etc.).
 * Each string row is 5 columns wide (`#` = foreground, `.` = background).
 */
const BITMAP_FONT_5X7: Record<string, readonly string[]> = {
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "..##.", ".#...", "#....", "#####"],
  "3": [".###.", "#...#", "....#", "..##.", "....#", "#...#", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": [".###.", "#....", "####.", "#...#", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "#...#", ".###."],
  u: [".....", ".....", "#...#", "#...#", "#...#", "#..##", ".##.#"],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
};

export const DEFAULT_SOM_MAX_MARKS = 40;
export const MAX_SOM_MAX_MARKS = 100;

function isCandidateSomNode(node: ComputerUiNode): boolean {
  if (!node.isEnabled || node.isOffscreen) return false;
  if (node.rect.width <= 0 || node.rect.height <= 0) return false;
  if (node.patterns.length > 0) return true;
  return INTERACTIVE_CONTROL_TYPES.has(node.controlType.trim().toLowerCase());
}

/**
 * Projects UIA controls from physical OS screen coordinates into the screenshot image pixel space,
 * filtering out giant containers, tiny specks, out-of-viewport nodes, and near-duplicate overlays.
 */
export function buildSomMarksFromUiTree(input: {
  uiTree: ComputerUiTreeSnapshot;
  imageWidth: number;
  imageHeight: number;
  /** Physical screen rectangle represented by the screenshot image */
  referencePhysicalRect: ComputerRect;
  maxMarks?: number;
}): ComputerSomMark[] {
  const { uiTree, imageWidth, imageHeight, referencePhysicalRect } = input;
  if (
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    referencePhysicalRect.width <= 0 ||
    referencePhysicalRect.height <= 0
  ) {
    return [];
  }

  const limit = Math.max(
    1,
    Math.min(MAX_SOM_MAX_MARKS, Math.round(input.maxMarks ?? DEFAULT_SOM_MAX_MARKS)),
  );
  const scaleX = imageWidth / referencePhysicalRect.width;
  const scaleY = imageHeight / referencePhysicalRect.height;
  const imageArea = imageWidth * imageHeight;

  const marks: ComputerSomMark[] = [];

  for (const node of uiTree.nodes) {
    if (marks.length >= limit) break;
    if (!isCandidateSomNode(node)) continue;

    const rawLeft = (node.rect.left - referencePhysicalRect.left) * scaleX;
    const rawTop = (node.rect.top - referencePhysicalRect.top) * scaleY;
    const rawRight = (node.rect.left + node.rect.width - referencePhysicalRect.left) * scaleX;
    const rawBottom = (node.rect.top + node.rect.height - referencePhysicalRect.top) * scaleY;

    // Skip controls completely outside the captured frame
    if (rawRight <= 0 || rawBottom <= 0 || rawLeft >= imageWidth || rawTop >= imageHeight) {
      continue;
    }

    const clampedLeft = Math.max(0, Math.min(imageWidth - 1, Math.round(rawLeft)));
    const clampedTop = Math.max(0, Math.min(imageHeight - 1, Math.round(rawTop)));
    const clampedRight = Math.max(clampedLeft, Math.min(imageWidth, Math.round(rawRight)));
    const clampedBottom = Math.max(clampedTop, Math.min(imageHeight, Math.round(rawBottom)));
    const w = clampedRight - clampedLeft;
    const h = clampedBottom - clampedTop;

    // Filter out tiny specks (< 8x8 px) and full-canvas wrapper containers (> 85% area)
    if (w < 8 || h < 8) continue;
    if (w * h > imageArea * 0.85) continue;

    const centerX = Math.max(0, Math.min(imageWidth - 1, Math.round(clampedLeft + w / 2)));
    const centerY = Math.max(0, Math.min(imageHeight - 1, Math.round(clampedTop + h / 2)));

    // Deduplicate nearly identical overlapping boxes
    const duplicate = marks.some(
      (existing) =>
        Math.abs(existing.center.x - centerX) <= 4 &&
        Math.abs(existing.center.y - centerY) <= 4 &&
        Math.abs(existing.box.width - w) <= 8 &&
        Math.abs(existing.box.height - h) <= 8,
    );
    if (duplicate) continue;

    const cleanName = node.name.replace(/\s+/g, " ").trim();
    marks.push({
      refId: node.refId,
      controlType: node.controlType,
      name: cleanName.length > 60 ? `${cleanName.slice(0, 57)}...` : cleanName,
      patterns: node.patterns,
      box: { left: clampedLeft, top: clampedTop, width: w, height: h },
      center: { x: centerX, y: centerY },
    });
  }

  return marks;
}

function setBgraPixel(
  buf: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha = 255,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const idx = (y * width + x) * 4;
  if (alpha >= 255) {
    buf[idx] = b;
    buf[idx + 1] = g;
    buf[idx + 2] = r;
    buf[idx + 3] = 255;
    return;
  }
  const inv = 255 - alpha;
  const curB = buf[idx] ?? 0;
  const curG = buf[idx + 1] ?? 0;
  const curR = buf[idx + 2] ?? 0;
  buf[idx] = Math.round((b * alpha + curB * inv) / 255);
  buf[idx + 1] = Math.round((g * alpha + curG * inv) / 255);
  buf[idx + 2] = Math.round((r * alpha + curR * inv) / 255);
  buf[idx + 3] = 255;
}

function fillRect(
  buf: Uint8Array,
  imgW: number,
  imgH: number,
  x: number,
  y: number,
  w: number,
  h: number,
  color: RgbColor,
  alpha = 255,
): void {
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(imgW, x + w);
  const y1 = Math.min(imgH, y + h);
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      setBgraPixel(buf, imgW, imgH, px, py, color.r, color.g, color.b, alpha);
    }
  }
}

function strokeRect(
  buf: Uint8Array,
  imgW: number,
  imgH: number,
  x: number,
  y: number,
  w: number,
  h: number,
  thickness: number,
  color: RgbColor,
  alpha = 255,
): void {
  if (w <= 0 || h <= 0 || thickness <= 0) return;
  fillRect(buf, imgW, imgH, x, y, w, thickness, color, alpha);
  fillRect(buf, imgW, imgH, x, y + h - thickness, w, thickness, color, alpha);
  fillRect(buf, imgW, imgH, x, y, thickness, h, color, alpha);
  fillRect(buf, imgW, imgH, x + w - thickness, y, thickness, h, color, alpha);
}

function drawBitmapLabel(
  buf: Uint8Array,
  imgW: number,
  imgH: number,
  text: string,
  startX: number,
  startY: number,
  scale: number,
  color: RgbColor,
): void {
  let cursorX = startX;
  const fallbackGlyph = BITMAP_FONT_5X7["-"] ?? [];
  for (const ch of text) {
    const glyph = BITMAP_FONT_5X7[ch] ?? fallbackGlyph;
    for (let row = 0; row < glyph.length; row++) {
      const line = glyph[row];
      if (!line) continue;
      for (let col = 0; col < line.length; col++) {
        if (line[col] === "#") {
          fillRect(
            buf,
            imgW,
            imgH,
            cursorX + col * scale,
            startY + row * scale,
            scale,
            scale,
            color,
            255,
          );
        }
      }
    }
    cursorX += (5 + 1) * scale;
  }
}

function rectsOverlap(a: ComputerRect, b: ComputerRect): boolean {
  return (
    a.left < b.left + b.width &&
    a.left + a.width > b.left &&
    a.top < b.top + b.height &&
    a.top + a.height > b.top
  );
}

/**
 * Draws Set-of-Marks (SoM) bounding boxes and numbered badges directly onto an Electron BGRA bitmap buffer.
 * Pure, zero-dependency pixel renderer (<3ms for 1440x900) so it works identically in Electron and unit tests.
 */
export function renderSomOverlayOnBgraBitmap(
  bgraBuffer: Buffer | Uint8Array,
  width: number,
  height: number,
  marks: readonly ComputerSomMark[],
): Buffer {
  const expectedLen = width * height * 4;
  const out = Buffer.from(bgraBuffer);
  if (width <= 0 || height <= 0 || out.length < expectedLen || marks.length === 0) {
    return out;
  }

  const white: RgbColor = { r: 255, g: 255, b: 255 };
  const fontScale = width >= 1800 ? 2 : 1;
  const glyphW = 5 * fontScale;
  const glyphGap = fontScale;
  const glyphH = 7 * fontScale;
  const padX = fontScale >= 2 ? 5 : 3;
  const padY = fontScale >= 2 ? 3 : 2;
  const placedBadges: ComputerRect[] = [];

  const fallbackColor: RgbColor = { r: 229, g: 57, b: 53 };
  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i];
    if (!mark) continue;
    const color = SOM_PALETTE[i % SOM_PALETTE.length] ?? fallbackColor;
    const { left, top, width: bw, height: bh } = mark.box;

    // Subtle 1px white halo + crisp 2px colored box so marks pop on both light and dark UIs
    strokeRect(out, width, height, left - 1, top - 1, bw + 2, bh + 2, 1, white, 210);
    strokeRect(out, width, height, left, top, bw, bh, 2, color, 240);

    // Compute compact badge dimensions for refId (e.g. "u1", "u24")
    const label = mark.refId;
    const textW = Math.max(glyphW, label.length * (glyphW + glyphGap) - glyphGap);
    const badgeW = textW + padX * 2;
    const badgeH = glyphH + padY * 2;

    // Try candidate anchor positions to avoid badge collisions and stay inside frame
    const candidates: Array<{ x: number; y: number }> = [
      { x: left, y: top - badgeH - 1 }, // Above top-left corner (preferred, zero occlusion)
      { x: left + 2, y: top + 2 }, // Inside top-left corner
      { x: left + bw - badgeW, y: top - badgeH - 1 }, // Above top-right corner
      { x: left + bw - badgeW - 2, y: top + 2 }, // Inside top-right corner
      { x: left, y: top + bh + 1 }, // Below bottom-left corner
    ];

    let chosen: ComputerRect | null = null;
    for (const c of candidates) {
      const clampedLeft = Math.max(1, Math.min(width - badgeW - 1, c.x));
      const clampedTop = Math.max(1, Math.min(height - badgeH - 1, c.y));
      const candidateRect: ComputerRect = {
        left: clampedLeft,
        top: clampedTop,
        width: badgeW,
        height: badgeH,
      };
      if (!placedBadges.some((b) => rectsOverlap(b, candidateRect))) {
        chosen = candidateRect;
        break;
      }
    }
    if (!chosen) {
      chosen = {
        left: Math.max(1, Math.min(width - badgeW - 1, left)),
        top: Math.max(1, Math.min(height - badgeH - 1, top)),
        width: badgeW,
        height: badgeH,
      };
    }
    placedBadges.push(chosen);

    // Draw solid high-contrast badge pill with 1px white outline and crisp white label
    strokeRect(
      out,
      width,
      height,
      chosen.left - 1,
      chosen.top - 1,
      chosen.width + 2,
      chosen.height + 2,
      1,
      white,
      245,
    );
    fillRect(out, width, height, chosen.left, chosen.top, chosen.width, chosen.height, color, 245);
    drawBitmapLabel(
      out,
      width,
      height,
      label,
      chosen.left + padX,
      chosen.top + padY,
      fontScale,
      white,
    );
  }

  return out;
}
