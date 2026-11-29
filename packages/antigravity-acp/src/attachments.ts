import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ContentBlock } from "@agentclientprotocol/sdk";
import type { AttachmentInput } from "@agy-desktop/shared";
import { extractOfficeDocumentMarkdown } from "./officeParser.ts";

const IMAGE_MIMES = new Set(["image/bmp", "image/jpeg", "image/png", "image/webp"]);
const AUDIO_MIMES = new Set([
  "audio/aac",
  "audio/flac",
  "audio/mp3",
  "audio/mpeg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/webm",
]);
const OFFICE_OOXML_EXTS = new Set([".xlsx", ".docx", ".pptx"]);
const OFFICE_OOXML_MIMES = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
const BINARY_NON_TEXT_EXTS = new Set([
  ".xls",
  ".doc",
  ".ppt",
  ".zip",
  ".tar",
  ".gz",
  ".7z",
  ".rar",
  ".exe",
  ".dll",
  ".bin",
  ".sqlite",
  ".db",
]);
const TEXT_MIMES = new Set([
  "application/json",
  "application/javascript",
  "application/typescript",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/x-sh",
]);
const TEXT_EXTS = new Set([
  ".txt",
  ".md",
  ".json",
  ".jsonl",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".csv",
  ".tsv",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".html",
  ".htm",
  ".css",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".c",
  ".cpp",
  ".h",
  ".sh",
  ".sql",
  ".diff",
  ".patch",
  ".log",
]);

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_BYTES = 1 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

export function buildPromptContentBlocks(
  text: string,
  attachments: AttachmentInput[] = [],
): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  const trimmed = text.trim();
  if (trimmed) {
    blocks.push({ type: "text", text: trimmed });
  }

  let totalBytes = 0;

  for (const att of attachments) {
    if (!fs.existsSync(att.path)) continue;
    const stat = fs.statSync(att.path);
    if (!stat.isFile()) continue;

    const ext = path.extname(att.name || att.path).toLowerCase();
    const mime = att.mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const isImage = att.type === "image" && IMAGE_MIMES.has(mime);
    const isAudio = att.type === "file" && AUDIO_MIMES.has(mime);
    const isPdf = att.type === "file" && (mime === "application/pdf" || ext === ".pdf");
    const isOfficeOoxml =
      att.type === "file" && (OFFICE_OOXML_EXTS.has(ext) || OFFICE_OOXML_MIMES.has(mime));
    const isText =
      att.type === "file" &&
      !isOfficeOoxml &&
      !isPdf &&
      !BINARY_NON_TEXT_EXTS.has(ext) &&
      (TEXT_EXTS.has(ext) || mime.startsWith("text/") || TEXT_MIMES.has(mime));

    const uri = pathToFileURL(att.path).href;

    if (isPdf) {
      if (totalBytes + stat.size <= MAX_TOTAL_BYTES) {
        totalBytes += stat.size;
        blocks.push({
          type: "resource_link",
          uri,
          name: att.name,
          mimeType: "application/pdf",
          size: stat.size,
        });
      }
      continue;
    }

    // Dual-track Office handling: attach original path via resource_link AND structured Markdown extract
    if (isOfficeOoxml) {
      blocks.push({
        type: "resource_link",
        uri,
        name: att.name,
        mimeType: mime || "application/octet-stream",
        size: stat.size,
      });
      const extracted = extractOfficeDocumentMarkdown(att.path);
      if (extracted) {
        const extractedBytes = Buffer.byteLength(extracted, "utf8");
        if (totalBytes + extractedBytes <= MAX_TOTAL_BYTES) {
          totalBytes += extractedBytes;
          blocks.push({
            type: "resource",
            resource: {
              uri: `${uri}#extracted.md`,
              mimeType: "text/markdown",
              text: extracted,
            },
          });
        }
      }
      continue;
    }

    const limit = isImage
      ? MAX_IMAGE_BYTES
      : isAudio
        ? MAX_AUDIO_BYTES
        : isText
          ? MAX_TEXT_BYTES
          : 0;
    if (limit === 0 || stat.size > limit || totalBytes + stat.size > MAX_TOTAL_BYTES) {
      blocks.push({
        type: "resource_link",
        uri,
        name: att.name,
        mimeType: mime || "application/octet-stream",
        size: stat.size,
      });
      continue;
    }

    const bytes = fs.readFileSync(att.path);
    totalBytes += bytes.byteLength;

    if (isImage) {
      blocks.push({
        type: "image",
        data: bytes.toString("base64"),
        mimeType: mime,
      });
    } else if (isAudio) {
      blocks.push({
        type: "audio",
        data: bytes.toString("base64"),
        mimeType: mime,
      });
    } else if (isText) {
      const decoded = bytes.toString("utf8");
      if (!decoded.includes("\0")) {
        blocks.push({
          type: "resource",
          resource: {
            uri,
            mimeType: mime || "text/plain",
            text: decoded,
          },
        });
      } else {
        // Fallback to resource_link so binary files misclassified as text/plain are never silently dropped
        blocks.push({
          type: "resource_link",
          uri,
          name: att.name,
          mimeType: "application/octet-stream",
          size: stat.size,
        });
      }
    }
  }

  return blocks;
}
