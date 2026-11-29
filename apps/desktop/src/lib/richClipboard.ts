export interface EmbeddedClipboardImage {
  mimeType: string;
  dataBase64: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Builds a clean, XSS-safe HTML clipboard payload embedding both data-URI images and message text
 * so pasting into rich editors (Word, Notion, Feishu, WeChat, or AGY Desktop Composer) preserves
 * images and text together.
 */
export function buildRichClipboardHtml(text: string, imageDataUrls: string[]): string {
  const validImages = imageDataUrls.filter((u) =>
    /^data:image\/(png|jpeg|jpg|webp|gif|bmp|avif);base64,[A-Za-z0-9+/=]+$/i.test(u.trim()),
  );
  const parts: string[] = [];
  for (const dataUrl of validImages) {
    parts.push(
      `<p><img data-agy-clipboard-image="1" src="${dataUrl.trim()}" alt="image" style="max-width:100%;" /></p>`,
    );
  }
  const trimmedText = text.trim();
  if (trimmedText) {
    const escaped = escapeHtml(text).replace(/\r?\n/g, "<br>");
    parts.push(`<div>${escaped}</div>`);
  }
  return parts.join("");
}

const DATA_IMAGE_SRC_RE =
  /<img\b[^>]*\bsrc=["'](data:image\/(png|jpeg|jpg|webp|gif|bmp|avif);base64,([A-Za-z0-9+/=\s]+))["'][^>]*>/gi;

/**
 * Extracts embedded base64 images from `text/html` clipboard payloads (e.g. multi-image messages
 * copied from AGY Desktop or rich documents). Caps at 10 images per paste.
 */
export function extractEmbeddedClipboardImages(html: string): EmbeddedClipboardImage[] {
  if (!html?.includes("data:image/")) return [];
  const results: EmbeddedClipboardImage[] = [];
  const seen = new Set<string>();
  DATA_IMAGE_SRC_RE.lastIndex = 0;
  let match: RegExpExecArray | null = DATA_IMAGE_SRC_RE.exec(html);
  while (match !== null && results.length < 10) {
    const rawSubtype = (match[2] ?? "png").toLowerCase();
    const mimeType = rawSubtype === "jpg" ? "image/jpeg" : `image/${rawSubtype}`;
    const dataBase64 = (match[3] ?? "").replace(/\s+/g, "");
    if (dataBase64.length > 0 && !seen.has(dataBase64)) {
      seen.add(dataBase64);
      results.push({ mimeType, dataBase64 });
    }
    match = DATA_IMAGE_SRC_RE.exec(html);
  }
  return results;
}
