import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const MAX_ZIP_FILES = 200;
const MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_ARCHIVE_BYTES = 50 * 1024 * 1024;
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export interface ZipEntryData {
  name: string;
  content: Buffer;
}

/**
 * Validate a ZIP entry path against Zip-Slip traversal, absolute paths, drive letters, and null bytes.
 */
export function validateSafeZipEntryPath(rawName: string): string {
  if (!rawName || rawName.includes("\0")) {
    throw new Error(`Unsafe ZIP entry path: "${rawName}"`);
  }
  const normalized = rawName.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Zip-Slip blocked (absolute path): "${rawName}"`);
  }
  const segments = normalized.split("/").filter((s) => s.length > 0 && s !== ".");
  for (const seg of segments) {
    if (seg === "..") {
      throw new Error(`Zip-Slip blocked (parent traversal): "${rawName}"`);
    }
    if (WINDOWS_RESERVED_NAME_RE.test(seg)) {
      throw new Error(`Unsafe ZIP entry path (Windows reserved device name): "${rawName}"`);
    }
  }
  return segments.join("/");
}

/**
 * Pure Node ZIP parser (supports method 0 STORED and method 8 DEFLATE) with strict Zip-Slip and real
 * post-decompression Zip-Bomb size guards.
 */
export function parseZipEntries(
  zipBuffer: Buffer,
  limits?: { maxFiles?: number; maxSingleFileBytes?: number; maxTotalBytes?: number },
): ZipEntryData[] {
  const maxFiles = limits?.maxFiles ?? MAX_ZIP_FILES;
  const maxSingleFileBytes = limits?.maxSingleFileBytes ?? MAX_SINGLE_FILE_BYTES;
  const maxTotalBytes = limits?.maxTotalBytes ?? MAX_TOTAL_BYTES;

  if (zipBuffer.length < 22) {
    throw new Error("Invalid ZIP archive: file is smaller than minimum ZIP size.");
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const minEocd = Math.max(0, zipBuffer.length - 65557);
  for (let i = zipBuffer.length - 22; i >= minEocd; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP archive: End of Central Directory record not found.");
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  if (totalEntries > maxFiles) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${maxFiles}).`);
  }

  const entries: ZipEntryData[] = [];
  let cursor = cdOffset;
  let declaredTotal = 0;
  let actualTotalBytes = 0;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Invalid ZIP archive: corrupt Central Directory header.");
    }
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const rawName = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    const isDir = rawName.endsWith("/") || rawName.endsWith("\\");
    const safeName = validateSafeZipEntryPath(rawName);
    if (isDir || !safeName) continue;

    if (uncompressedSize > maxSingleFileBytes) {
      throw new Error(`ZIP entry "${safeName}" exceeds max single-file size limit.`);
    }
    declaredTotal += uncompressedSize;
    if (declaredTotal > maxTotalBytes) {
      throw new Error("ZIP archive exceeds maximum total uncompressed size limit.");
    }

    if (
      localHeaderOffset + 30 > zipBuffer.length ||
      zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error(`Invalid ZIP local file header for "${safeName}".`);
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuffer.length) {
      throw new Error(`ZIP entry "${safeName}" is truncated.`);
    }

    const rawSlice = zipBuffer.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (method === 0) {
      content = Buffer.from(rawSlice);
    } else if (method === 8) {
      const remainingBudget = Math.max(0, maxTotalBytes - actualTotalBytes);
      const inflateCap = Math.min(maxSingleFileBytes, remainingBudget);
      try {
        content = zlib.inflateRawSync(rawSlice, { maxOutputLength: inflateCap });
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        const msg = err instanceof Error ? err.message : String(err);
        if (
          code === "ERR_BUFFER_TOO_LARGE" ||
          /buffer length|buffer larger than|maxOutputLength|limit/i.test(msg)
        ) {
          throw new Error(`ZIP archive exceeds maximum uncompressed size limit at "${safeName}".`);
        }
        throw err;
      }
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for "${safeName}".`);
    }

    // Enforce real post-decompression size bounds regardless of spoofed ZIP header values
    if (content.length > maxSingleFileBytes) {
      throw new Error(`ZIP entry "${safeName}" exceeds actual max single-file size limit.`);
    }
    actualTotalBytes += content.length;
    if (actualTotalBytes > maxTotalBytes) {
      throw new Error("ZIP archive exceeds actual maximum total uncompressed size limit.");
    }

    entries.push({ name: safeName, content });
  }

  return entries;
}

/**
 * Extracts a validated `.zip` / `.piplug` archive into `destDir`, flattening a single top-level wrapper folder
 * when `manifest.json` / `plugin.json` is nested inside one root directory.
 */
export function extractZipSafely(zipPath: string, destDir: string): string[] {
  const stat = fs.statSync(zipPath);
  if (!stat.isFile()) {
    throw new Error(`ZIP archive path is not a regular file: "${zipPath}"`);
  }
  if (stat.size > MAX_ZIP_ARCHIVE_BYTES) {
    throw new Error(
      `ZIP archive exceeds maximum archive size limit (${MAX_ZIP_ARCHIVE_BYTES} bytes).`,
    );
  }
  const buf = fs.readFileSync(zipPath);
  const entries = parseZipEntries(buf);
  if (entries.length === 0) {
    throw new Error("ZIP archive is empty.");
  }

  // Detect optional single top-level wrapper folder (e.g., my-plugin/manifest.json)
  let stripPrefix = "";
  const hasRootManifest = entries.some(
    (e) => e.name === "manifest.json" || e.name === "plugin.json",
  );
  if (!hasRootManifest) {
    const firstParts = new Set(entries.map((e) => e.name.split("/")[0] ?? ""));
    if (firstParts.size === 1) {
      const candidate = [...firstParts][0] ?? "";
      if (
        candidate &&
        entries.some(
          (e) => e.name === `${candidate}/manifest.json` || e.name === `${candidate}/plugin.json`,
        )
      ) {
        stripPrefix = `${candidate}/`;
      }
    }
  }

  fs.mkdirSync(destDir, { recursive: true });
  const destResolved = path.resolve(destDir);
  const written: string[] = [];

  for (const entry of entries) {
    const rel =
      stripPrefix && entry.name.startsWith(stripPrefix)
        ? entry.name.slice(stripPrefix.length)
        : entry.name;
    const safeRel = validateSafeZipEntryPath(rel);
    if (!safeRel) continue;
    const targetPath = path.resolve(destResolved, safeRel);
    const relativeCheck = path.relative(destResolved, targetPath);
    if (relativeCheck.startsWith("..") || path.isAbsolute(relativeCheck)) {
      throw new Error(`Zip-Slip blocked during extraction: "${entry.name}"`);
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, entry.content);
    written.push(safeRel);
  }

  return written;
}

// --- Standard ZIP writer helper (for tests & archive packaging) ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = (CRC_TABLE[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function createZipBuffer(files: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const dataBuf = typeof f.content === "string" ? Buffer.from(f.content, "utf8") : f.content;
    const checksum = crc32(dataBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}
