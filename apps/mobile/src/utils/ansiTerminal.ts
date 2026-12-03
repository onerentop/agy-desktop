export interface AnsiTerminalSpan {
  text: string;
  color?: string;
  bold?: boolean;
  dim?: boolean;
}

export interface AnsiTerminalLine {
  key: string;
  spans: AnsiTerminalSpan[];
}

interface StyledCell {
  char: string;
  color?: string;
  bold?: boolean;
  dim?: boolean;
}

/**
 * Dark-terminal-friendly ANSI 16-color foreground palette.
 */
const ANSI_SGR_FG_COLORS: Record<number, string> = {
  30: "#6b7280",
  31: "#f87171",
  32: "#34d399",
  33: "#fbbf24",
  34: "#60a5fa",
  35: "#e879f9",
  36: "#22d3ee",
  37: "#e5e7eb",
  90: "#9ca3af",
  91: "#fca5a5",
  92: "#6ee7b7",
  93: "#fde047",
  94: "#93c5fd",
  95: "#f0abfc",
  96: "#67e8f9",
  97: "#f9fafb",
};

const ANSI_256_BASE16: readonly string[] = [
  "#6b7280",
  "#f87171",
  "#34d399",
  "#fbbf24",
  "#60a5fa",
  "#e879f9",
  "#22d3ee",
  "#e5e7eb",
  "#9ca3af",
  "#fca5a5",
  "#6ee7b7",
  "#fde047",
  "#93c5fd",
  "#f0abfc",
  "#67e8f9",
  "#f9fafb",
];

function flushCellsToLine(cells: StyledCell[], lineIndex: number): AnsiTerminalLine {
  const spans: AnsiTerminalSpan[] = [];
  for (const cell of cells) {
    const prev = spans[spans.length - 1];
    if (
      prev &&
      prev.color === cell.color &&
      Boolean(prev.bold) === Boolean(cell.bold) &&
      Boolean(prev.dim) === Boolean(cell.dim)
    ) {
      prev.text += cell.char;
      continue;
    }
    const nextSpan: AnsiTerminalSpan = { text: cell.char };
    if (cell.color) nextSpan.color = cell.color;
    if (cell.bold) nextSpan.bold = true;
    if (cell.dim) nextSpan.dim = true;
    spans.push(nextSpan);
  }
  return {
    key: `line-${lineIndex}`,
    spans,
  };
}

function isPrivateCsiParams(params: string): boolean {
  if (!params) return false;
  const first = params.charCodeAt(0);
  return first >= 0x3c && first <= 0x3f; // '<', '=', '>', '?'
}

/**
 * Zero-dependency pure ANSI terminal line parser for dark mobile terminal views.
 * - Handles `\r\n`, standalone `\r` (in-line carriage overwrite), `\x1b[2K` / `\x1b[K` (erase in line)
 * - Parses standard ANSI SGR (`0` reset, `1` bold, `2` dim, `22` normal intensity, `30-37`/`90-97` fg, `39` default fg)
 * - Cleanly strips unknown CSI / OSC / ESC control sequences and non-printable C0 bytes
 */
export function parseAnsiTerminalLines(rawText: string): AnsiTerminalLine[] {
  if (!rawText) return [];

  const lines: AnsiTerminalLine[] = [];
  let cells: StyledCell[] = [];
  let cursor = 0;

  let fgColor: string | undefined;
  let bold = false;
  let dim = false;

  const applySgr = (rawParams: string): void => {
    const parts = rawParams === "" ? ["0"] : rawParams.split(";");
    const codes = parts.map((part) => (part === "" ? 0 : Number.parseInt(part, 10)));

    for (let k = 0; k < codes.length; k += 1) {
      const code = codes[k];
      if (code === undefined || !Number.isFinite(code)) continue;

      if (code === 0) {
        fgColor = undefined;
        bold = false;
        dim = false;
      } else if (code === 1) {
        bold = true;
      } else if (code === 2) {
        dim = true;
      } else if (code === 22) {
        bold = false;
        dim = false;
      } else if (code === 39) {
        fgColor = undefined;
      } else if (ANSI_SGR_FG_COLORS[code]) {
        fgColor = ANSI_SGR_FG_COLORS[code];
      } else if (code === 38) {
        const subMode = codes[k + 1];
        if (subMode === 5) {
          const paletteIdx = codes[k + 2];
          if (
            typeof paletteIdx === "number" &&
            Number.isFinite(paletteIdx) &&
            paletteIdx >= 0 &&
            paletteIdx < ANSI_256_BASE16.length
          ) {
            fgColor = ANSI_256_BASE16[paletteIdx];
          }
          k += 2;
        } else if (subMode === 2) {
          const r = codes[k + 2];
          const g = codes[k + 3];
          const b = codes[k + 4];
          if (
            typeof r === "number" &&
            typeof g === "number" &&
            typeof b === "number" &&
            Number.isFinite(r) &&
            Number.isFinite(g) &&
            Number.isFinite(b)
          ) {
            const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
            fgColor = `rgb(${clamp(r)}, ${clamp(g)}, ${clamp(b)})`;
          }
          k += 4;
        }
      } else if (code === 48) {
        const subMode = codes[k + 1];
        if (subMode === 5) {
          k += 2;
        } else if (subMode === 2) {
          k += 4;
        }
      }
    }
  };

  let i = 0;
  while (i < rawText.length) {
    const code = rawText.charCodeAt(i);

    // Carriage return (\r\n or standalone \r)
    if (code === 0x0d) {
      if (rawText.charCodeAt(i + 1) === 0x0a) {
        lines.push(flushCellsToLine(cells, lines.length));
        cells = [];
        cursor = 0;
        i += 2;
      } else {
        cursor = 0;
        i += 1;
      }
      continue;
    }

    // Line feed (\n)
    if (code === 0x0a) {
      lines.push(flushCellsToLine(cells, lines.length));
      cells = [];
      cursor = 0;
      i += 1;
      continue;
    }

    // Backspace (\b)
    if (code === 0x08) {
      if (cursor > 0) cursor -= 1;
      i += 1;
      continue;
    }

    // Escape sequences (\x1b...)
    if (code === 0x1b) {
      const next = rawText.charCodeAt(i + 1);
      if (Number.isNaN(next)) {
        i += 1;
        continue;
      }

      // CSI: ESC [ ... finalByte
      if (next === 0x5b) {
        let j = i + 2;
        while (j < rawText.length) {
          const c = rawText.charCodeAt(j);
          if (c >= 0x40 && c <= 0x7e) break;
          j += 1;
        }
        if (j >= rawText.length) {
          i = rawText.length;
          continue;
        }
        const finalByte = rawText.charCodeAt(j);
        const params = rawText.slice(i + 2, j);
        i = j + 1;

        if (!isPrivateCsiParams(params)) {
          if (finalByte === 0x6d) {
            // 'm' — SGR
            applySgr(params);
          } else if (finalByte === 0x4b) {
            // 'K' — Erase in Line (EL)
            const trimmed = params.trim();
            const mode = trimmed === "" ? 0 : Number.parseInt(trimmed, 10);
            if (mode === 0) {
              cells.splice(cursor);
            } else if (mode === 1) {
              const limit = Math.min(cursor + 1, cells.length);
              for (let p = 0; p < limit; p += 1) {
                cells[p] = { char: " " };
              }
            } else if (mode === 2 || mode === 3) {
              cells = [];
              cursor = 0;
            }
          } else if (finalByte === 0x47) {
            // 'G' — Cursor Horizontal Absolute (1-based)
            const trimmed = params.trim();
            const col = trimmed === "" ? 1 : Number.parseInt(trimmed, 10);
            if (Number.isFinite(col) && col >= 1) {
              cursor = col - 1;
            }
          }
        }
        continue;
      }

      // OSC / DCS / SOS / PM / APC string sequences terminated by BEL (\x07) or ST (ESC \)
      if (
        next === 0x5d || // ']' OSC
        next === 0x50 || // 'P' DCS
        next === 0x58 || // 'X' SOS
        next === 0x5e || // '^' PM
        next === 0x5f // '_' APC
      ) {
        let j = i + 2;
        while (j < rawText.length) {
          const c = rawText.charCodeAt(j);
          if (c === 0x07) {
            j += 1;
            break;
          }
          if (c === 0x1b && rawText.charCodeAt(j + 1) === 0x5c) {
            j += 2;
            break;
          }
          j += 1;
        }
        i = j;
        continue;
      }

      // Standard 2/3-byte ESC sequences (e.g. ESC ( B, ESC =, ESC >, ESC 7, ESC c)
      let j = i + 1;
      while (j < rawText.length) {
        const c = rawText.charCodeAt(j);
        if (c >= 0x20 && c <= 0x2f) {
          j += 1;
          continue;
        }
        break;
      }
      i = j < rawText.length ? j + 1 : rawText.length;
      continue;
    }

    // Strip non-printable C0/DEL control bytes except horizontal tab (\t = 0x09)
    if ((code < 0x20 && code !== 0x09) || code === 0x7f) {
      i += 1;
      continue;
    }

    const cp = rawText.codePointAt(i) ?? code;
    const ch = String.fromCodePoint(cp);
    const step = cp > 0xffff ? 2 : 1;

    while (cells.length < cursor) {
      cells.push({ char: " " });
    }

    const nextCell: StyledCell = { char: ch };
    if (fgColor) nextCell.color = fgColor;
    if (bold) nextCell.bold = true;
    if (dim) nextCell.dim = true;
    cells[cursor] = nextCell;
    cursor += 1;
    i += step;
  }

  if (cells.length > 0) {
    lines.push(flushCellsToLine(cells, lines.length));
  }

  return lines;
}
