import { describe, expect, it } from "vitest";
import {
  collectToolViewedImages,
  extractToolCallImagePaths,
  isPreviewableImagePath,
} from "./toolImages.ts";

describe("isPreviewableImagePath", () => {
  it("accepts common local and file:// image paths across extensions and cases", () => {
    expect(isPreviewableImagePath("screenshots/home.png")).toBe(true);
    expect(isPreviewableImagePath("D:\\workspace\\SHOT.JPG")).toBe(true);
    expect(isPreviewableImagePath("assets/banner.avif?v=2#top")).toBe(true);
    expect(isPreviewableImagePath("file:///C:/Users/demo/pic%201.webp")).toBe(true);
    expect(isPreviewableImagePath('"./out/chart.svg"')).toBe(true);
  });

  it("rejects remote URLs, data/blob URIs, control chars, and non-image paths", () => {
    expect(isPreviewableImagePath("https://example.com/a.png")).toBe(false);
    expect(isPreviewableImagePath("http://localhost:3000/a.jpg")).toBe(false);
    expect(isPreviewableImagePath("data:image/png;base64,AAAA")).toBe(false);
    expect(isPreviewableImagePath("blob:https://example.com/123")).toBe(false);
    expect(isPreviewableImagePath("bad\npath.png")).toBe(false);
    expect(isPreviewableImagePath("src/index.ts")).toBe(false);
    expect(isPreviewableImagePath(".png")).toBe(false);
  });
});

describe("extractToolCallImagePaths", () => {
  it("extracts deduplicated image paths from changedPaths, rawInput, and output", () => {
    const paths = extractToolCallImagePaths({
      changedPaths: ["out/snap.png", "./out\\snap.png"],
      rawInput: {
        filePath: "docs/diagram.webp",
        AbsolutePath: "C:\\temp\\preview.jpg",
      },
      output: [
        "Saved image to: ./artifacts/screen.png",
        '![alt](charts/loss.svg "Loss")',
        '{"savedPath":"C:\\\\tmp\\\\result.avif"}',
      ].join("\n"),
    });

    expect(paths).toEqual([
      "out/snap.png",
      "docs/diagram.webp",
      "C:\\temp\\preview.jpg",
      "./artifacts/screen.png",
      "charts/loss.svg",
      "C:\\tmp\\result.avif",
    ]);
  });

  it("caps extracted images per tool call at 8", () => {
    const changedPaths = Array.from({ length: 12 }, (_, idx) => `img-${idx}.png`);
    const paths = extractToolCallImagePaths({ changedPaths });
    expect(paths).toHaveLength(8);
    expect(paths[0]).toBe("img-0.png");
    expect(paths[7]).toBe("img-7.png");
  });
});

describe("collectToolViewedImages", () => {
  it("skips failed tools and transitions pending to false once a later call completes", () => {
    const images = collectToolViewedImages([
      { status: "failed", changedPaths: ["broken.png"] },
      { status: "in_progress", rawInput: { path: "live/a.png" } },
      { status: "pending", rawInput: { path: "live/b.png" } },
      { status: "completed", rawInput: { path: "./live/a.png" } },
    ]);

    expect(images).toEqual([
      { path: "live/a.png", label: "a.png", pending: false },
      { path: "live/b.png", label: "b.png", pending: true },
    ]);
  });

  it("enforces maxImages limit", () => {
    const tools = Array.from({ length: 5 }, (_, i) => ({
      status: "completed",
      changedPaths: [`a-${i}.png`, `b-${i}.png`],
    }));
    const images = collectToolViewedImages(tools, 4);
    expect(images).toHaveLength(4);
    expect(images.map((i) => i.label)).toEqual(["a-0.png", "b-0.png", "a-1.png", "b-1.png"]);
  });
});
