/**
 * Mobile attachment preprocessing helper:
 * - Auto-resizes & compresses large camera photos / screenshots to <= 1600px JPEG so they
 *   stay crisp for code OCR while fitting comfortably within the 1.3MB mobile/relay limit.
 * - Encodes non-image files (code, logs, JSON, PDF, Markdown) cleanly to Base64.
 */

export const MAX_MOBILE_ATTACHMENT_BYTES = 1_250_000;
export const MAX_MOBILE_ATTACHMENTS = 6;
const MAX_IMAGE_DIMENSION = 1600;

export interface PreparedAttachmentPayload {
  name: string;
  mimeType: string;
  type: "image" | "file";
  dataBase64: string;
  sizeBytes: number;
  previewDataUrl?: string;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("无法读取文件内容"));
      }
    };
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

function stripDataUrlPrefix(dataUrl: string): string {
  const idx = dataUrl.indexOf(",");
  return idx === -1 ? dataUrl : dataUrl.slice(idx + 1);
}

function estimateBase64Bytes(base64: string): number {
  const clean = base64.replace(/=+$/, "");
  return Math.floor((clean.length * 3) / 4);
}

async function compressImageDataUrl(
  dataUrl: string,
  originalMime: string,
): Promise<{ dataUrl: string; mimeType: string; base64: string; sizeBytes: number } | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return null;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(null);
          return;
        }
        const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const targetMime = originalMime === "image/png" && scale === 1 ? "image/png" : "image/jpeg";
        const qualities = targetMime === "image/jpeg" ? [0.84, 0.72, 0.58] : [undefined];
        let best: { dataUrl: string; mimeType: string; base64: string; sizeBytes: number } | null =
          null;

        for (const q of qualities) {
          const outUrl =
            q !== undefined ? canvas.toDataURL(targetMime, q) : canvas.toDataURL(targetMime);
          const b64 = stripDataUrlPrefix(outUrl);
          const bytes = estimateBase64Bytes(b64);
          best = { dataUrl: outUrl, mimeType: targetMime, base64: b64, sizeBytes: bytes };
          if (bytes <= MAX_MOBILE_ATTACHMENT_BYTES) {
            break;
          }
        }
        // Final fallback to compressed JPEG if PNG was still too large
        if (best && best.sizeBytes > MAX_MOBILE_ATTACHMENT_BYTES && targetMime !== "image/jpeg") {
          const fallbackUrl = canvas.toDataURL("image/jpeg", 0.76);
          const b64 = stripDataUrlPrefix(fallbackUrl);
          best = {
            dataUrl: fallbackUrl,
            mimeType: "image/jpeg",
            base64: b64,
            sizeBytes: estimateBase64Bytes(b64),
          };
        }
        resolve(best);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export async function prepareFileForMobileUpload(file: File): Promise<PreparedAttachmentPayload> {
  const mime = (file.type || "").toLowerCase();
  const isImage =
    mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(file.name);

  if (!isImage && file.size > MAX_MOBILE_ATTACHMENT_BYTES) {
    throw new Error(
      `文件「${file.name}」超过 ${formatFileSize(MAX_MOBILE_ATTACHMENT_BYTES)} 传输上限`,
    );
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  if (isImage) {
    const rawB64 = stripDataUrlPrefix(rawDataUrl);
    const rawSize = estimateBase64Bytes(rawB64);

    // Compress large photos/screenshots for fast LAN & Cloud Relay upload
    if (rawSize > 320 * 1024 || mime === "image/heic" || !mime) {
      const compressed = await compressImageDataUrl(rawDataUrl, mime || "image/jpeg");
      if (compressed && compressed.sizeBytes <= MAX_MOBILE_ATTACHMENT_BYTES) {
        const extAdjustedName =
          compressed.mimeType === "image/jpeg" && !/\.jpe?g$/i.test(file.name)
            ? `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`
            : file.name || "photo.jpg";
        return {
          name: extAdjustedName,
          mimeType: compressed.mimeType,
          type: "image",
          dataBase64: compressed.base64,
          sizeBytes: compressed.sizeBytes,
          previewDataUrl: compressed.dataUrl,
        };
      }
    }

    if (rawSize > MAX_MOBILE_ATTACHMENT_BYTES) {
      throw new Error(
        `图片「${file.name}」压缩后仍超过 ${formatFileSize(MAX_MOBILE_ATTACHMENT_BYTES)} 上限`,
      );
    }

    return {
      name: file.name || "image.png",
      mimeType: mime || "image/png",
      type: "image",
      dataBase64: rawB64,
      sizeBytes: rawSize,
      previewDataUrl: rawDataUrl,
    };
  }

  const fileB64 = stripDataUrlPrefix(rawDataUrl);
  const fileSize = estimateBase64Bytes(fileB64);
  if (fileSize > MAX_MOBILE_ATTACHMENT_BYTES) {
    throw new Error(
      `文件「${file.name}」超过 ${formatFileSize(MAX_MOBILE_ATTACHMENT_BYTES)} 传输上限`,
    );
  }

  return {
    name: file.name || "attachment.txt",
    mimeType: mime || "text/plain",
    type: "file",
    dataBase64: fileB64,
    sizeBytes: fileSize,
  };
}
