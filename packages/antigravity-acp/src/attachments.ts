import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ContentBlock } from "@agentclientprotocol/sdk";
import type { AttachmentInput } from "@agy-desktop/shared";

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
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".html",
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

    const mime = att.mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const isImage = att.type === "image" && IMAGE_MIMES.has(mime);
    const isAudio = att.type === "file" && AUDIO_MIMES.has(mime);
    const isPdf = att.type === "file" && mime === "application/pdf";
    const isText =
      att.type === "file" &&
      (mime.startsWith("text/") ||
        TEXT_MIMES.has(mime) ||
        TEXT_EXTS.has(path.extname(att.name).toLowerCase()));

    const uri = pathToFileURL(att.path).href;

    if (isPdf) {
      if (totalBytes + stat.size <= MAX_TOTAL_BYTES) {
        totalBytes += stat.size;
        blocks.push({
          type: "resource_link",
          uri,
          name: att.name,
          mimeType: mime,
          size: stat.size,
        });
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
      }
    }
  }

  return blocks;
}
