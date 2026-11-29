import { describe, expect, it } from "vitest";
import {
  buildRichClipboardHtml,
  extractEmbeddedClipboardImages,
} from "../src/lib/richClipboard.ts";

describe("Rich clipboard (text + images) helpers", () => {
  it("builds XSS-safe HTML containing embedded images and escaped text, then round-trips multiple images", () => {
    const img1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
    const img2 = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD";
    const invalidSrc = "javascript:alert(1)";

    const html = buildRichClipboardHtml('Hello <script>alert("x")</script>\nLine 2', [
      img1,
      invalidSrc,
      img2,
    ]);

    expect(html).toContain(img1);
    expect(html).toContain(img2);
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;<br>Line 2");

    const extracted = extractEmbeddedClipboardImages(html);
    expect(extracted).toEqual([
      { mimeType: "image/png", dataBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB" },
      { mimeType: "image/jpeg", dataBase64: "/9j/4AAQSkZJRgABAQAAAQABAAD" },
    ]);
  });

  it("returns empty array for plain HTML without base64 images and deduplicates repeated images", () => {
    expect(extractEmbeddedClipboardImages("<p>plain text</p>")).toEqual([]);
    const dupHtml =
      '<img src="data:image/png;base64,AAAA" /><img src="data:image/png;base64,AAAA" />';
    expect(extractEmbeddedClipboardImages(dupHtml)).toEqual([
      { mimeType: "image/png", dataBase64: "AAAA" },
    ]);
  });
});
