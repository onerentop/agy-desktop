import { describe, expect, it, vi } from "vitest";
import {
  type AnnotationStroke,
  buildAnnotatedImagePrompt,
  buildImageGenerationPrompt,
  clampZoom,
  IMAGE_ASPECT_RATIOS,
  IMAGE_STYLE_PRESETS,
  normalizeRotation,
  renderAnnotationsToCanvas,
  stepZoom,
} from "../src/lib/imageControlUtils.ts";

describe("imageControlUtils", () => {
  it("exposes expected aspect ratios and style presets", () => {
    expect(IMAGE_ASPECT_RATIOS.map((r) => r.value)).toEqual(["1:1", "16:9", "9:16", "4:3", "3:2"]);
    expect(IMAGE_STYLE_PRESETS).toContain("photorealistic");
    expect(IMAGE_STYLE_PRESETS).toContain("ui-design");
  });

  it("builds structured zh-CN and en-US image generation prompts", () => {
    expect(
      buildImageGenerationPrompt({
        prompt: "   ",
        aspectRatio: "1:1",
        style: "auto",
        locale: "zh-CN",
      }),
    ).toBe("");

    const zhPrompt = buildImageGenerationPrompt({
      prompt: "极简白色桌面应用图标",
      aspectRatio: "16:9",
      style: "ui-design",
      referenceRole: "style",
      hasReferenceImages: true,
      locale: "zh-CN",
    });
    expect(zhPrompt).toContain("极简白色桌面应用图标");
    expect(zhPrompt).toContain("画幅比例：16:9");
    expect(zhPrompt).toContain("现代精致 UI");
    expect(zhPrompt).toContain("参考附带图片的色彩与视觉风格");

    const enPromptNoRef = buildImageGenerationPrompt({
      prompt: "Isometric cozy desk setup",
      aspectRatio: "4:3",
      style: "3d-render",
      referenceRole: "edit",
      hasReferenceImages: false,
      locale: "en-US",
    });
    expect(enPromptNoRef).toContain("Isometric cozy desk setup");
    expect(enPromptNoRef).toContain("Aspect ratio: 4:3");
    expect(enPromptNoRef).toContain("soft studio 3D render");
    expect(enPromptNoRef).not.toContain("Reference image:");
  });

  it("builds annotated image edit prompts for both locales", () => {
    const zhWithOrig = buildAnnotatedImagePrompt("把按钮改成绿色", true, "zh-CN");
    expect(zhWithOrig).toContain("原图");
    expect(zhWithOrig).toContain("把按钮改成绿色");

    const zhFallback = buildAnnotatedImagePrompt("  ", false, "zh-CN");
    expect(zhFallback).not.toContain("原图");
    expect(zhFallback).toContain("优化修改");

    const enPrompt = buildAnnotatedImagePrompt("Remove the logo", true, "en-US");
    expect(enPrompt).toContain("original image");
    expect(enPrompt).toContain("Remove the logo");
  });

  it("clamps zoom, steps zoom, and normalizes rotation cleanly", () => {
    expect(clampZoom(0.05)).toBe(0.25);
    expect(clampZoom(99)).toBe(4);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(1.3333)).toBe(1.33);

    expect(stepZoom(1, "in")).toBe(1.25);
    expect(stepZoom(1, "out")).toBe(0.75);
    expect(stepZoom(2, "in")).toBe(2.5);
    expect(stepZoom(4, "in")).toBe(4);
    expect(stepZoom(0.25, "out")).toBe(0.25);

    expect(normalizeRotation(0)).toBe(0);
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(450)).toBe(90);
  });

  it("renders brush, rect, and arrow strokes onto a 2D canvas context", () => {
    const calls: string[] = [];
    const ctx = {
      lineCap: "butt",
      lineJoin: "miter",
      strokeStyle: "",
      fillStyle: "",
      globalAlpha: 1,
      lineWidth: 1,
      save: vi.fn(() => calls.push("save")),
      restore: vi.fn(() => calls.push("restore")),
      beginPath: vi.fn(() => calls.push("beginPath")),
      moveTo: vi.fn(() => calls.push("moveTo")),
      lineTo: vi.fn(() => calls.push("lineTo")),
      closePath: vi.fn(() => calls.push("closePath")),
      stroke: vi.fn(() => calls.push("stroke")),
      fill: vi.fn(() => calls.push("fill")),
      fillRect: vi.fn(() => calls.push("fillRect")),
      strokeRect: vi.fn(() => calls.push("strokeRect")),
      setLineDash: vi.fn(() => calls.push("setLineDash")),
    } as unknown as CanvasRenderingContext2D;

    const strokes: AnnotationStroke[] = [
      { kind: "brush", color: "#ff4d4f", size: 8, points: [] },
      {
        kind: "brush",
        color: "#ff4d4f",
        size: 8,
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.5, y: 0.6 },
        ],
      },
      { kind: "rect", color: "#3b82f6", size: 4, x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.7 },
      { kind: "arrow", color: "#40c977", size: 8, x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.9 },
    ];

    renderAnnotationsToCanvas(ctx, 1000, 800, strokes);

    expect(ctx.save).toHaveBeenCalledTimes(4);
    expect(ctx.restore).toHaveBeenCalledTimes(4);
    expect(ctx.moveTo).toHaveBeenCalledWith(100, 160);
    expect(ctx.lineTo).toHaveBeenCalledWith(500, 480);
    expect(ctx.fillRect).toHaveBeenCalledWith(
      expect.closeTo(200, 6),
      expect.closeTo(160, 6),
      expect.closeTo(600, 6),
      expect.closeTo(400, 6),
    );
    expect(ctx.strokeRect).toHaveBeenCalledWith(
      expect.closeTo(200, 6),
      expect.closeTo(160, 6),
      expect.closeTo(600, 6),
      expect.closeTo(400, 6),
    );
    expect(ctx.fill).toHaveBeenCalledTimes(1);
    expect(calls).toContain("setLineDash");
  });
});
