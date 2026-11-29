import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const MAX_OFFICE_FILE_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 512;
const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 15 * 1024 * 1024;
const DEFAULT_MAX_EXTRACTED_CHARS = 28_000;

export interface ParsedSheet {
  name: string;
  rows: string[][];
  totalRows: number;
  totalCols: number;
  truncated: boolean;
}

export interface ParsedSpreadsheet {
  sheets: ParsedSheet[];
}

export type ParsedWordBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string; listItem?: boolean }
  | { kind: "table"; rows: string[][] };

export interface ParsedWordDocument {
  blocks: ParsedWordBlock[];
}

export interface ParsedSlide {
  index: number;
  paragraphs: string[];
  tables: string[][][];
}

export interface ParsedPresentation {
  slides: ParsedSlide[];
}

interface ZipEntryRecord {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

/**
 * Minimal, zero-dependency ZIP archive reader built on Node's native `node:zlib`.
 * Parses the End-of-Central-Directory (EOCD) and Central Directory headers with strict
 * zip-bomb limits (entry count & uncompressed size caps).
 */
export function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  if (buf.length < 22) return result;

  // Locate EOCD signature 0x06054b50 from the tail (comment can be up to 65535 bytes)
  const searchStart = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= searchStart; i -= 1) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return result;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries: ZipEntryRecord[] = [];
  let ptr = centralDirOffset;

  for (let i = 0; i < Math.min(totalEntries, MAX_ZIP_ENTRIES); i += 1) {
    if (ptr + 46 > buf.length) break;
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const compressionMethod = buf.readUInt16LE(ptr + 10);
    const compressedSize = buf.readUInt32LE(ptr + 20);
    const uncompressedSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);
    const name = buf
      .subarray(ptr + 46, ptr + 46 + nameLen)
      .toString("utf8")
      .replace(/\\/g, "/");
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    ptr += 46 + nameLen + extraLen + commentLen;
  }

  for (const entry of entries) {
    if (entry.name.endsWith("/")) continue;
    if (entry.uncompressedSize > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) continue;
    const lh = entry.localHeaderOffset;
    if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) continue;
    const localNameLen = buf.readUInt16LE(lh + 26);
    const localExtraLen = buf.readUInt16LE(lh + 28);
    const dataStart = lh + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > buf.length) continue;
    const slice = buf.subarray(dataStart, dataEnd);
    try {
      if (entry.compressionMethod === 0) {
        result.set(entry.name, Buffer.from(slice));
      } else if (entry.compressionMethod === 8) {
        const inflated = zlib.inflateRawSync(slice, {
          maxOutputLength: MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES,
        });
        result.set(entry.name, inflated);
      }
    } catch {
      // Skip malformed or oversized entry safely
    }
  }
  return result;
}

export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function getXmlAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = re.exec(attrs);
  if (!m) return null;
  return decodeXmlEntities(m[1] ?? m[2] ?? "");
}

function columnLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    const code = letters.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      idx = idx * 26 + (code - 96);
    }
  }
  return Math.max(0, idx - 1);
}

export function indexToColumnLetters(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || "A";
}

function extractTextRunsFromXml(xml: string, tagName: string): string {
  const parts: string[] = [];
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "g");
  for (let m = re.exec(xml); m !== null; m = re.exec(xml)) {
    parts.push(decodeXmlEntities(m[1] ?? ""));
  }
  return parts.join("");
}

/**
 * Parses an OOXML `.xlsx` spreadsheet buffer into worksheets and 2D string grids.
 */
export function parseXlsxBuffer(
  buf: Buffer,
  options?: { maxRowsPerSheet?: number; maxCols?: number },
): ParsedSpreadsheet {
  const maxRows = options?.maxRowsPerSheet ?? 250;
  const maxCols = options?.maxCols ?? 40;
  const files = readZipEntries(buf);
  if (files.size === 0) return { sheets: [] };

  // 1. Shared strings table
  const sharedStrings: string[] = [];
  const sstBuf = files.get("xl/sharedStrings.xml");
  if (sstBuf) {
    const sstXml = sstBuf.toString("utf8");
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    for (let m = siRe.exec(sstXml); m !== null; m = siRe.exec(sstXml)) {
      const inner = m[1] ?? "";
      sharedStrings.push(extractTextRunsFromXml(inner, "t"));
    }
  }

  // 2. Workbook relationships (rId -> target path)
  const relMap = new Map<string, string>();
  const relsBuf = files.get("xl/_rels/workbook.xml.rels");
  if (relsBuf) {
    const relsXml = relsBuf.toString("utf8");
    const relRe = /<Relationship\b([^>]*)\/?>/g;
    for (let m = relRe.exec(relsXml); m !== null; m = relRe.exec(relsXml)) {
      const attrs = m[1] ?? "";
      const id = getXmlAttr(attrs, "Id");
      const target = getXmlAttr(attrs, "Target");
      if (id && target) {
        const normalized = target.startsWith("/")
          ? target.replace(/^\/+/, "")
          : target.startsWith("xl/")
            ? target
            : `xl/${target.replace(/^\.\//, "")}`;
        relMap.set(id, normalized);
      }
    }
  }

  // 3. Sheet manifest from xl/workbook.xml
  const sheetEntries: Array<{ name: string; target: string }> = [];
  const wbBuf = files.get("xl/workbook.xml");
  if (wbBuf) {
    const wbXml = wbBuf.toString("utf8");
    const sheetRe = /<sheet\b([^>]*)\/?>/g;
    for (let m = sheetRe.exec(wbXml); m !== null; m = sheetRe.exec(wbXml)) {
      const attrs = m[1] ?? "";
      const name = getXmlAttr(attrs, "name") || `Sheet ${sheetEntries.length + 1}`;
      const rId = getXmlAttr(attrs, "r:id") || getXmlAttr(attrs, "id");
      const target = rId ? relMap.get(rId) : null;
      if (target && files.has(target)) {
        sheetEntries.push({ name, target });
      }
    }
  }

  // Fallback: discover xl/worksheets/sheet*.xml directly if workbook.xml didn't map them
  if (sheetEntries.length === 0) {
    const discovered = Array.from(files.keys())
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = Number.parseInt(/sheet(\d+)/i.exec(a)?.[1] ?? "0", 10);
        const nb = Number.parseInt(/sheet(\d+)/i.exec(b)?.[1] ?? "0", 10);
        return na - nb;
      });
    for (let i = 0; i < discovered.length; i += 1) {
      const target = discovered[i];
      if (target) sheetEntries.push({ name: `Sheet ${i + 1}`, target });
    }
  }

  const sheets: ParsedSheet[] = [];
  for (const entry of sheetEntries) {
    const sheetBuf = files.get(entry.target);
    if (!sheetBuf) continue;
    const xml = sheetBuf.toString("utf8");
    const parsedRows: string[][] = [];
    let totalRows = 0;
    let totalCols = 0;

    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    for (let rm = rowRe.exec(xml); rm !== null; rm = rowRe.exec(xml)) {
      totalRows += 1;
      if (parsedRows.length >= maxRows) continue;
      const rowInner = rm[1] ?? "";
      const cells: string[] = [];
      let fallbackCol = 0;

      const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
      for (let cm = cellRe.exec(rowInner); cm !== null; cm = cellRe.exec(rowInner)) {
        const attrs = cm[1] ?? "";
        const body = cm[2] ?? "";
        const ref = getXmlAttr(attrs, "r");
        const colLetters = ref ? /^([A-Za-z]+)/.exec(ref)?.[1] : null;
        const colIdx = colLetters ? columnLettersToIndex(colLetters) : fallbackCol;
        fallbackCol = colIdx + 1;
        if (colIdx >= maxCols) continue;

        const cellType = getXmlAttr(attrs, "t") ?? "";
        let value = "";
        if (cellType === "s") {
          const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
          const sIdx = vMatch ? Number.parseInt((vMatch[1] ?? "").trim(), 10) : -1;
          value = sIdx >= 0 && sIdx < sharedStrings.length ? (sharedStrings[sIdx] ?? "") : "";
        } else if (cellType === "inlineStr") {
          value = extractTextRunsFromXml(body, "t");
        } else if (cellType === "b") {
          const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
          value = (vMatch?.[1] ?? "").trim() === "1" ? "TRUE" : "FALSE";
        } else {
          const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
          if (vMatch && (vMatch[1] ?? "").trim().length > 0) {
            value = decodeXmlEntities((vMatch[1] ?? "").trim());
          } else {
            const fMatch = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(body);
            if (fMatch && (fMatch[1] ?? "").trim().length > 0) {
              value = `=${decodeXmlEntities((fMatch[1] ?? "").trim())}`;
            }
          }
        }

        while (cells.length <= colIdx) cells.push("");
        cells[colIdx] = value;
      }

      // Trim trailing empty cells in the row
      while (cells.length > 0 && cells[cells.length - 1] === "") {
        cells.pop();
      }
      if (cells.length > totalCols) totalCols = cells.length;
      parsedRows.push(cells);
    }

    // Normalize row width to totalCols
    for (const row of parsedRows) {
      while (row.length < totalCols) row.push("");
    }

    sheets.push({
      name: entry.name,
      rows: parsedRows,
      totalRows,
      totalCols,
      truncated: totalRows > parsedRows.length,
    });
  }

  return { sheets };
}

/**
 * RFC 4180 compliant CSV/TSV parser supporting quoted fields, embedded newlines, and UTF-8 BOM.
 */
export function parseDelimitedText(
  rawText: string,
  delimiter: "," | "\t" = ",",
  options?: { maxRows?: number; maxCols?: number; sheetName?: string },
): ParsedSpreadsheet {
  const maxRows = options?.maxRows ?? 300;
  const maxCols = options?.maxCols ?? 40;
  const text = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let totalRows = 0;
  let totalCols = 0;

  let currentRow: string[] = [];
  let field = "";
  let inQuotes = false;

  const pushRow = () => {
    // Skip trailing empty line at EOF
    if (currentRow.length === 1 && currentRow[0] === "" && field === "") return;
    totalRows += 1;
    if (rows.length < maxRows) {
      const sliced = currentRow.slice(0, maxCols);
      if (sliced.length > totalCols) totalCols = sliced.length;
      rows.push(sliced);
    }
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      currentRow.push(field);
      field = "";
      pushRow();
      currentRow = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || currentRow.length > 0) {
    currentRow.push(field);
    pushRow();
  }

  for (const row of rows) {
    while (row.length < totalCols) row.push("");
  }

  return {
    sheets: [
      {
        name: options?.sheetName ?? (delimiter === "\t" ? "TSV" : "CSV"),
        rows,
        totalRows,
        totalCols,
        truncated: totalRows > rows.length,
      },
    ],
  };
}

function extractWordParagraphText(pXml: string): {
  text: string;
  headingLevel: number | null;
  listItem: boolean;
} {
  let headingLevel: number | null = null;
  const styleMatch = /<w:pStyle\b([^>]*)\/?>/.exec(pXml);
  if (styleMatch) {
    const val = getXmlAttr(styleMatch[1] ?? "", "w:val") ?? "";
    const headingMatch = /^(?:Heading|标题|Title)\s*([1-6])?$/i.exec(val.trim());
    if (headingMatch) {
      headingLevel = headingMatch[1] ? Number.parseInt(headingMatch[1], 10) : 1;
    } else if (/^[1-6]$/.test(val.trim())) {
      headingLevel = Number.parseInt(val.trim(), 10);
    }
  }
  const listItem = /<w:numPr\b/.test(pXml);

  const pieces: string[] = [];
  const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g;
  for (let m = tokenRe.exec(pXml); m !== null; m = tokenRe.exec(pXml)) {
    const full = m[0] ?? "";
    if (full.startsWith("<w:tab")) {
      pieces.push("\t");
    } else if (full.startsWith("<w:br") || full.startsWith("<w:cr")) {
      pieces.push("\n");
    } else {
      pieces.push(decodeXmlEntities(m[1] ?? ""));
    }
  }
  return { text: pieces.join("").trim(), headingLevel, listItem };
}

/**
 * Parses an OOXML `.docx` document buffer into headings, paragraphs, and tables in reading order.
 */
export function parseDocxBuffer(buf: Buffer): ParsedWordDocument {
  const files = readZipEntries(buf);
  const docBuf = files.get("word/document.xml");
  if (!docBuf) return { blocks: [] };
  const xml = docBuf.toString("utf8");
  const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/.exec(xml);
  const body = bodyMatch ? (bodyMatch[1] ?? "") : xml;

  const blocks: ParsedWordBlock[] = [];
  let cursor = 0;

  // Walk top-level <w:p> and <w:tbl> blocks in document order
  while (cursor < body.length) {
    const nextP = body.indexOf("<w:p", cursor);
    const nextTbl = body.indexOf("<w:tbl", cursor);
    if (nextP < 0 && nextTbl < 0) break;

    const pickTbl = nextTbl >= 0 && (nextP < 0 || nextTbl < nextP);
    if (pickTbl) {
      // Ensure exact tag match (<w:tbl> or <w:tbl ...)
      const chAfter = body[nextTbl + 6];
      if (
        chAfter !== ">" &&
        chAfter !== " " &&
        chAfter !== "\t" &&
        chAfter !== "\n" &&
        chAfter !== "/"
      ) {
        cursor = nextTbl + 6;
        continue;
      }
      const endTbl = body.indexOf("</w:tbl>", nextTbl);
      if (endTbl < 0) break;
      const tblXml = body.slice(nextTbl, endTbl + 8);
      cursor = endTbl + 8;

      const rows: string[][] = [];
      const trRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
      for (let tm = trRe.exec(tblXml); tm !== null; tm = trRe.exec(tblXml)) {
        const rowCells: string[] = [];
        const tcRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
        for (let cm = tcRe.exec(tm[1] ?? ""); cm !== null; cm = tcRe.exec(tm[1] ?? "")) {
          const cellParas: string[] = [];
          const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
          for (let pm = pRe.exec(cm[1] ?? ""); pm !== null; pm = pRe.exec(cm[1] ?? "")) {
            const { text } = extractWordParagraphText(pm[0] ?? "");
            if (text) cellParas.push(text);
          }
          rowCells.push(cellParas.join(" / "));
        }
        if (rowCells.length > 0) rows.push(rowCells);
      }
      if (rows.length > 0) {
        blocks.push({ kind: "table", rows });
      }
    } else {
      const chAfter = body[nextP + 4];
      if (
        chAfter !== ">" &&
        chAfter !== " " &&
        chAfter !== "\t" &&
        chAfter !== "\n" &&
        chAfter !== "/"
      ) {
        cursor = nextP + 4;
        continue;
      }
      const selfCloseEnd = body.indexOf("/>", nextP);
      const openTagEnd = body.indexOf(">", nextP);
      if (openTagEnd < 0) break;
      if (selfCloseEnd >= 0 && selfCloseEnd < openTagEnd) {
        cursor = selfCloseEnd + 2;
        continue;
      }
      const endP = body.indexOf("</w:p>", openTagEnd);
      if (endP < 0) break;
      const pXml = body.slice(nextP, endP + 6);
      cursor = endP + 6;

      const { text, headingLevel, listItem } = extractWordParagraphText(pXml);
      if (!text) continue;
      if (headingLevel !== null) {
        blocks.push({ kind: "heading", level: Math.min(6, Math.max(1, headingLevel)), text });
      } else {
        blocks.push({ kind: "paragraph", text, ...(listItem ? { listItem: true } : {}) });
      }
    }
  }

  return { blocks };
}

/**
 * Parses an OOXML `.pptx` presentation buffer into ordered slides with paragraphs and tables.
 */
export function parsePptxBuffer(buf: Buffer): ParsedPresentation {
  const files = readZipEntries(buf);
  const slideKeys = Array.from(files.keys())
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number.parseInt(/slide(\d+)/i.exec(a)?.[1] ?? "0", 10);
      const nb = Number.parseInt(/slide(\d+)/i.exec(b)?.[1] ?? "0", 10);
      return na - nb;
    });

  const slides: ParsedSlide[] = [];
  for (let i = 0; i < slideKeys.length; i += 1) {
    const key = slideKeys[i];
    if (!key) continue;
    const sBuf = files.get(key);
    if (!sBuf) continue;
    const xml = sBuf.toString("utf8");

    const tables: string[][][] = [];
    const xmlWithoutTables = xml.replace(/<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/g, (tblFull) => {
      const rows: string[][] = [];
      const trRe = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g;
      for (let tm = trRe.exec(tblFull); tm !== null; tm = trRe.exec(tblFull)) {
        const cells: string[] = [];
        const tcRe = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g;
        for (let cm = tcRe.exec(tm[1] ?? ""); cm !== null; cm = tcRe.exec(tm[1] ?? "")) {
          cells.push(extractTextRunsFromXml(cm[1] ?? "", "a:t").trim());
        }
        if (cells.length > 0) rows.push(cells);
      }
      if (rows.length > 0) tables.push(rows);
      return "";
    });

    const paragraphs: string[] = [];
    const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
    for (let pm = pRe.exec(xmlWithoutTables); pm !== null; pm = pRe.exec(xmlWithoutTables)) {
      const text = extractTextRunsFromXml(pm[1] ?? "", "a:t").trim();
      if (text) paragraphs.push(text);
    }

    slides.push({ index: i + 1, paragraphs, tables });
  }

  return { slides };
}

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function renderMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return "";
  const colCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
  if (colCount === 0) return "";
  const header = rows[0] ?? [];
  const lines: string[] = [];
  const padRow = (r: string[]) =>
    Array.from({ length: colCount }, (_v, idx) => escapeMdCell(r[idx] ?? ""));
  lines.push(`| ${padRow(header).join(" | ")} |`);
  lines.push(`| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`);
  for (let i = 1; i < rows.length; i += 1) {
    lines.push(`| ${padRow(rows[i] ?? []).join(" | ")} |`);
  }
  return lines.join("\n");
}

function truncateWithNotice(text: string, maxChars: number, fileName: string): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n... [Truncated at ${maxChars} chars. Full original file "${fileName}" is also attached via resource_link for script-based analysis.]`;
}

export function formatSpreadsheetToMarkdown(
  parsed: ParsedSpreadsheet,
  fileName: string,
  maxChars = DEFAULT_MAX_EXTRACTED_CHARS,
): string {
  if (parsed.sheets.length === 0) return "";
  const sections: string[] = [
    `# Spreadsheet Extract: ${fileName}`,
    `Sheets (${parsed.sheets.length}): ${parsed.sheets.map((s) => `${s.name} (${s.totalRows}×${s.totalCols})`).join(", ")}`,
  ];
  for (const sheet of parsed.sheets) {
    sections.push(`\n## Sheet: ${sheet.name} (${sheet.totalRows} rows × ${sheet.totalCols} cols)`);
    if (sheet.rows.length === 0) {
      sections.push("*(Empty sheet)*");
      continue;
    }
    sections.push(renderMarkdownTable(sheet.rows.slice(0, 80)));
    if (sheet.totalRows > 80 || sheet.truncated) {
      sections.push(
        `*(Showing first ${Math.min(80, sheet.rows.length)} of ${sheet.totalRows} rows; use original file path for full dataset.)*`,
      );
    }
  }
  return truncateWithNotice(sections.join("\n"), maxChars, fileName);
}

export function formatWordToMarkdown(
  parsed: ParsedWordDocument,
  fileName: string,
  maxChars = DEFAULT_MAX_EXTRACTED_CHARS,
): string {
  if (parsed.blocks.length === 0) return "";
  const parts: string[] = [`# Document Extract: ${fileName}\n`];
  for (const block of parsed.blocks) {
    if (block.kind === "heading") {
      parts.push(`${"#".repeat(Math.min(6, Math.max(1, block.level)))} ${block.text}\n`);
    } else if (block.kind === "paragraph") {
      parts.push(block.listItem ? `- ${block.text}` : `${block.text}\n`);
    } else if (block.kind === "table") {
      parts.push(`\n${renderMarkdownTable(block.rows)}\n`);
    }
  }
  return truncateWithNotice(parts.join("\n"), maxChars, fileName);
}

export function formatPresentationToMarkdown(
  parsed: ParsedPresentation,
  fileName: string,
  maxChars = DEFAULT_MAX_EXTRACTED_CHARS,
): string {
  if (parsed.slides.length === 0) return "";
  const parts: string[] = [
    `# Presentation Extract: ${fileName} (${parsed.slides.length} slides)\n`,
  ];
  for (const slide of parsed.slides) {
    parts.push(`## Slide ${slide.index}`);
    for (const para of slide.paragraphs) {
      parts.push(`- ${para}`);
    }
    for (const tbl of slide.tables) {
      parts.push(`\n${renderMarkdownTable(tbl)}`);
    }
    parts.push("");
  }
  return truncateWithNotice(parts.join("\n"), maxChars, fileName);
}

/**
 * Extracts structured Markdown from `.xlsx`, `.docx`, or `.pptx` files on disk so LLMs can
 * immediately inspect tables, headings, and slides without extra tool roundtrips.
 */
export function extractOfficeDocumentMarkdown(
  filePath: string,
  maxChars = DEFAULT_MAX_EXTRACTED_CHARS,
): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_OFFICE_FILE_BYTES) return null;
    const ext = path.extname(filePath).toLowerCase();
    const fileName = path.basename(filePath);
    if (ext === ".xlsx") {
      const parsed = parseXlsxBuffer(fs.readFileSync(filePath));
      const md = formatSpreadsheetToMarkdown(parsed, fileName, maxChars);
      return md || null;
    }
    if (ext === ".docx") {
      const parsed = parseDocxBuffer(fs.readFileSync(filePath));
      const md = formatWordToMarkdown(parsed, fileName, maxChars);
      return md || null;
    }
    if (ext === ".pptx") {
      const parsed = parsePptxBuffer(fs.readFileSync(filePath));
      const md = formatPresentationToMarkdown(parsed, fileName, maxChars);
      return md || null;
    }
    return null;
  } catch {
    return null;
  }
}
