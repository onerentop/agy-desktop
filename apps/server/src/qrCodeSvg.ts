/**
 * Pure local ISO/IEC 18004 QR Code (Model 2, Byte Mode, EC Level L, Versions 1..10)
 * SVG generator with zero external dependencies or network calls.
 */

interface VersionSpec {
  version: number;
  size: number;
  totalCodewords: number;
  ecPerBlock: number;
  blocks: number;
  alignmentCenters: number[];
}

// ISO/IEC 18004 Table 9 for EC Level L, Versions 1..10 (supports up to 271 UTF-8 bytes)
const VERSION_SPECS: VersionSpec[] = [
  { version: 1, size: 21, totalCodewords: 26, ecPerBlock: 7, blocks: 1, alignmentCenters: [] },
  {
    version: 2,
    size: 25,
    totalCodewords: 44,
    ecPerBlock: 10,
    blocks: 1,
    alignmentCenters: [6, 18],
  },
  {
    version: 3,
    size: 29,
    totalCodewords: 70,
    ecPerBlock: 15,
    blocks: 1,
    alignmentCenters: [6, 22],
  },
  {
    version: 4,
    size: 33,
    totalCodewords: 100,
    ecPerBlock: 20,
    blocks: 1,
    alignmentCenters: [6, 26],
  },
  {
    version: 5,
    size: 37,
    totalCodewords: 134,
    ecPerBlock: 26,
    blocks: 1,
    alignmentCenters: [6, 30],
  },
  {
    version: 6,
    size: 41,
    totalCodewords: 172,
    ecPerBlock: 18,
    blocks: 2,
    alignmentCenters: [6, 34],
  },
  {
    version: 7,
    size: 45,
    totalCodewords: 196,
    ecPerBlock: 20,
    blocks: 2,
    alignmentCenters: [6, 22, 38],
  },
  {
    version: 8,
    size: 49,
    totalCodewords: 242,
    ecPerBlock: 24,
    blocks: 2,
    alignmentCenters: [6, 24, 42],
  },
  {
    version: 9,
    size: 53,
    totalCodewords: 292,
    ecPerBlock: 30,
    blocks: 2,
    alignmentCenters: [6, 26, 46],
  },
  {
    version: 10,
    size: 57,
    totalCodewords: 346,
    ecPerBlock: 18,
    blocks: 4,
    alignmentCenters: [6, 28, 50],
  },
];

// GF(256) with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255] ?? 0;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a] ?? 0) + (GF_LOG[b] ?? 0)] ?? 0;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i] ?? 1;
    for (let j = 0; j < poly.length; j++) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coeff, factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = (data[i] ?? 0) ^ (res[0] ?? 0);
    for (let j = 0; j < ecCount - 1; j++) {
      res[j] = res[j + 1] ?? 0;
    }
    res[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) {
      res[j] = (res[j] ?? 0) ^ gfMul(gen[j + 1] ?? 0, factor);
    }
  }
  return res;
}

function selectVersion(byteLen: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    const dataCodewords = spec.totalCodewords - spec.ecPerBlock * spec.blocks;
    const countBits = spec.version <= 9 ? 8 : 16;
    const capacityBits = dataCodewords * 8;
    const requiredBits = 4 + countBits + byteLen * 8;
    if (requiredBits <= capacityBits) {
      return spec;
    }
  }
  throw new Error(`QR payload too long (${byteLen} bytes, max 271 bytes)`);
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataCodewords = spec.totalCodewords - spec.ecPerBlock * spec.blocks;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode: Byte (0100)
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  const maxBits = dataCodewords * 8;
  const terminatorLen = Math.min(4, maxBits - bits.length);
  pushBits(0, terminatorLen);
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const out = new Uint8Array(dataCodewords);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | (bits[i + b] ?? 0);
    }
    out[byteIdx++] = val;
  }

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < dataCodewords) {
    out[byteIdx++] = padBytes[padIdx % 2] ?? 0xec;
    padIdx++;
  }
  return out;
}

function buildFinalCodewords(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataCodewords = spec.totalCodewords - spec.ecPerBlock * spec.blocks;
  const shortBlockDataLen = Math.floor(dataCodewords / spec.blocks);
  const numLongBlocks = dataCodewords % spec.blocks;
  const numShortBlocks = spec.blocks - numLongBlocks;

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < spec.blocks; b++) {
    const len = shortBlockDataLen + (b >= numShortBlocks ? 1 : 0);
    const slice = data.subarray(offset, offset + len);
    offset += len;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, spec.ecPerBlock));
  }

  const out: number[] = [];
  const maxDataLen = shortBlockDataLen + (numLongBlocks > 0 ? 1 : 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) {
        out.push(block[i] ?? 0);
      }
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      out.push(ec[i] ?? 0);
    }
  }
  return new Uint8Array(out);
}

function computeFormatBits(mask: number): number {
  // EC Level L = 01
  const data = (0b01 << 3) | (mask & 0x7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penaltyScore(grid: boolean[][]): number {
  const n = grid.length;
  let score = 0;
  // Rule 1: runs of 5+ same color in rows and columns
  for (let r = 0; r < n; r++) {
    let runColor = grid[r]?.[0] ?? false;
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      const cur = grid[r]?.[c] ?? false;
      if (cur === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = cur;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < n; c++) {
    let runColor = grid[0]?.[c] ?? false;
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      const cur = grid[r]?.[c] ?? false;
      if (cur === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = cur;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r]?.[c] ?? false;
      if (
        v === (grid[r]?.[c + 1] ?? false) &&
        v === (grid[r + 1]?.[c] ?? false) &&
        v === (grid[r + 1]?.[c + 1] ?? false)
      ) {
        score += 3;
      }
    }
  }
  return score;
}

export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const dataCodewords = encodeDataCodewords(bytes, spec);
  const codewords = buildFinalCodewords(dataCodewords, spec);
  const n = spec.size;

  const isFunc: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const base: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    const row = base[r];
    const frow = isFunc[r];
    if (row && frow) {
      row[c] = dark;
      frow[c] = true;
    }
  };

  // Finder patterns + separators
  const placeFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        const dark = dist === 0 || dist === 1 || dist === 3;
        setFunc(r, c, dark);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = spec.alignmentCenters;
  for (const cr of centers) {
    for (const cc of centers) {
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === n - 7) || (cr === n - 7 && cc === 6)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  // Reserve format info strips & dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = n - 8; i < n; i++) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(n - 8, 8, true);

  // Version info for V >= 7
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = n - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in zig-zag order
  const dataBits: boolean[] = [];
  for (const cw of codewords) {
    for (let bit = 7; bit >= 0; bit--) {
      dataBits.push(((cw >>> bit) & 1) === 1);
    }
  }

  let bitIdx = 0;
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!isFunc[r]?.[c]) {
          const row = base[r];
          if (row) {
            row[c] = bitIdx < dataBits.length ? (dataBits[bitIdx] ?? false) : false;
          }
          bitIdx++;
        }
      }
    }
    upward = !upward;
  }

  const applyFormat = (grid: boolean[][], mask: number) => {
    const bits = computeFormatBits(mask);
    const set = (r: number, c: number, bitIndex: number) => {
      const row = grid[r];
      if (row) row[c] = ((bits >>> bitIndex) & 1) === 1;
    };
    // Around top-left finder
    for (let i = 0; i <= 5; i++) set(8, i, 14 - i);
    set(8, 7, 8);
    set(8, 8, 7);
    set(7, 8, 6);
    for (let i = 0; i <= 5; i++) set(5 - i, 8, 5 - i);
    // Split bottom-left & top-right
    for (let i = 0; i <= 6; i++) set(n - 1 - i, 8, 14 - i);
    for (let i = 0; i <= 7; i++) set(8, n - 8 + i, 7 - i);
    const darkRow = grid[n - 8];
    if (darkRow) darkRow[8] = true;
  };

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestGrid: boolean[][] = base;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row, r) =>
      row.map((val, c) => (isFunc[r]?.[c] ? val : maskBit(mask, r, c) ? !val : val)),
    );
    applyFormat(candidate, mask);
    const s = penaltyScore(candidate);
    if (s < bestScore) {
      bestScore = s;
      bestMask = mask;
      bestGrid = candidate;
    }
  }
  void bestMask;
  return bestGrid;
}

export function generateQrSvg(text: string, options?: { quietZone?: number }): string {
  const matrix = encodeQrMatrix(text);
  const quiet = options?.quietZone ?? 4;
  const n = matrix.length;
  const total = n + quiet * 2;
  const rects: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r]?.[c]) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1"/>`);
      }
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR Code">`,
    `<rect width="${total}" height="${total}" fill="#ffffff"/>`,
    `<g fill="#09090b">${rects.join("")}</g>`,
    `</svg>`,
  ].join("");
}
