export type ImageAspectRatio = "1:1" | "16:9" | "9:16" | "4:3" | "3:2";

export type ImageStylePreset =
  | "auto"
  | "photorealistic"
  | "ui-design"
  | "minimal-illustration"
  | "3d-render"
  | "icon-logo";

export type ImageReferenceRole = "edit" | "style" | "composition";

export interface ImageAspectRatioOption {
  value: ImageAspectRatio;
  label: string;
  boxW: number;
  boxH: number;
}

export const IMAGE_ASPECT_RATIOS: readonly ImageAspectRatioOption[] = [
  { value: "1:1", label: "1:1", boxW: 12, boxH: 12 },
  { value: "16:9", label: "16:9", boxW: 16, boxH: 9 },
  { value: "9:16", label: "9:16", boxW: 9, boxH: 16 },
  { value: "4:3", label: "4:3", boxW: 14, boxH: 10 },
  { value: "3:2", label: "3:2", boxW: 15, boxH: 10 },
];

export const IMAGE_STYLE_PRESETS: readonly ImageStylePreset[] = [
  "auto",
  "photorealistic",
  "ui-design",
  "minimal-illustration",
  "3d-render",
  "icon-logo",
];

export const IMAGE_REFERENCE_ROLES: readonly ImageReferenceRole[] = [
  "edit",
  "style",
  "composition",
];

const STYLE_PROMPT_ZH: Record<ImageStylePreset, string> = {
  auto: "",
  photorealistic: "写实摄影风格，自然光影与细腻纹理",
  "ui-design": "现代精致 UI 界面视觉风格，干净留白与清晰层次",
  "minimal-illustration": "极简扁平矢量插画风格，克制柔和配色",
  "3d-render": "柔和 3D 渲染质感，工作室柔光与精细材质",
  "icon-logo": "简洁现代图标/Logo 设计，高辨识度纯色背景",
};

const STYLE_PROMPT_EN: Record<ImageStylePreset, string> = {
  auto: "",
  photorealistic: "photorealistic photography, natural lighting and crisp detail",
  "ui-design": "modern refined UI visual design, clean spacing and clear hierarchy",
  "minimal-illustration": "minimalist editorial illustration, restrained harmonious palette",
  "3d-render": "soft studio 3D render, refined materials and clean lighting",
  "icon-logo": "clean modern icon/logo design, crisp silhouette on clean background",
};

const REF_ROLE_ZH: Record<ImageReferenceRole, string> = {
  edit: "请基于附带的参考图片进行编辑/修改",
  style: "请参考附带图片的色彩与视觉风格进行创作",
  composition: "请参考附带图片的构图与主体布局进行创作",
};

const REF_ROLE_EN: Record<ImageReferenceRole, string> = {
  edit: "Edit/modify based on the attached reference image",
  style: "Use the attached image as a visual style and palette reference",
  composition: "Use the attached image as a composition and layout reference",
};

/**
 * Builds a clean, structured image generation prompt that routes reliably to the built-in
 * `image-generator` subagent with explicit aspect ratio, style, and reference-image intent.
 */
export function buildImageGenerationPrompt(input: {
  prompt: string;
  aspectRatio: ImageAspectRatio;
  style: ImageStylePreset;
  referenceRole?: ImageReferenceRole;
  hasReferenceImages?: boolean;
  locale?: string | null;
}): string {
  const trimmed = input.prompt.trim();
  if (!trimmed) return "";
  const isZh = (input.locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const styleDesc = isZh ? STYLE_PROMPT_ZH[input.style] : STYLE_PROMPT_EN[input.style];
  const refLine =
    input.hasReferenceImages && input.referenceRole
      ? isZh
        ? REF_ROLE_ZH[input.referenceRole]
        : REF_ROLE_EN[input.referenceRole]
      : "";

  if (isZh) {
    const specs = [`画幅比例：${input.aspectRatio}`];
    if (styleDesc) specs.push(`视觉风格：${styleDesc}`);
    if (refLine) specs.push(`参考图说明：${refLine}`);
    return `请生成图片（并在回复中直接用 Markdown 展示生成结果）：\n${trimmed}\n\n要求：${specs.join("；")}。`;
  }
  const specs = [`Aspect ratio: ${input.aspectRatio}`];
  if (styleDesc) specs.push(`Style: ${styleDesc}`);
  if (refLine) specs.push(`Reference image: ${refLine}`);
  return `Please generate an image (and embed the result directly in your reply as Markdown):\n${trimmed}\n\nConstraints: ${specs.join("; ")}.`;
}

export function buildAnnotatedImagePrompt(
  instruction: string,
  hasOriginalReference: boolean,
  locale?: string | null,
): string {
  const isZh = (locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const trimmed = instruction.trim();
  if (isZh) {
    const refHint = hasOriginalReference
      ? "我附上了「原图」与「带标注区域的参考图」（图中的涂抹/红框/箭头标出了需要修改的位置）。"
      : "我附上了「带标注区域的参考图」（图中的涂抹/红框/箭头标出了需要修改的位置）。";
    return trimmed
      ? `${refHint}\n请按以下要求修改标注区域：${trimmed}`
      : `${refHint}\n请针对标注出的区域进行优化修改。`;
  }
  const refHint = hasOriginalReference
    ? "Attached are the original image and an annotated guide image (the highlighted mask/box/arrow marks the target region)."
    : "Attached is an annotated guide image (the highlighted mask/box/arrow marks the target region).";
  return trimmed
    ? `${refHint}\nPlease modify the marked region as requested: ${trimmed}`
    : `${refHint}\nPlease refine the marked region.`;
}

export const MIN_LIGHTBOX_ZOOM = 0.25;
export const MAX_LIGHTBOX_ZOOM = 4;

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_LIGHTBOX_ZOOM, Math.max(MIN_LIGHTBOX_ZOOM, Math.round(scale * 100) / 100));
}

export function stepZoom(current: number, direction: "in" | "out"): number {
  const delta = current >= 2 ? 0.5 : 0.25;
  return clampZoom(direction === "in" ? current + delta : current - delta);
}

export function normalizeRotation(deg: number): number {
  const mod = ((Math.round(deg) % 360) + 360) % 360;
  return mod;
}

export type AnnotationToolKind = "brush" | "rect" | "arrow";

export type AnnotationStroke =
  | {
      kind: "brush";
      color: string;
      size: number;
      points: Array<{ x: number; y: number }>;
    }
  | {
      kind: "rect";
      color: string;
      size: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }
  | {
      kind: "arrow";
      color: string;
      size: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    };

/**
 * Renders normalized (`0..1`) user annotations onto a 2D canvas context at any target resolution
 * so live overlay rendering and exported full-resolution composite PNG match identically.
 */
export function renderAnnotationsToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: readonly AnnotationStroke[],
): void {
  const scaleFactor = Math.max(1, Math.min(width, height) / 520);
  for (const stroke of strokes) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (stroke.kind === "brush") {
      if (stroke.points.length === 0) {
        ctx.restore();
        continue;
      }
      ctx.strokeStyle = stroke.color;
      ctx.globalAlpha = 0.42;
      ctx.lineWidth = Math.max(6, stroke.size * 3.2 * scaleFactor);
      ctx.beginPath();
      const first = stroke.points[0];
      if (first) {
        ctx.moveTo(first.x * width, first.y * height);
        if (stroke.points.length === 1) {
          ctx.lineTo(first.x * width + 0.5, first.y * height + 0.5);
        } else {
          for (let i = 1; i < stroke.points.length; i += 1) {
            const pt = stroke.points[i];
            if (pt) ctx.lineTo(pt.x * width, pt.y * height);
          }
        }
      }
      ctx.stroke();
    } else if (stroke.kind === "rect") {
      const rx = Math.min(stroke.x1, stroke.x2) * width;
      const ry = Math.min(stroke.y1, stroke.y2) * height;
      const rw = Math.abs(stroke.x2 - stroke.x1) * width;
      const rh = Math.abs(stroke.y2 - stroke.y1) * height;
      ctx.fillStyle = stroke.color;
      ctx.globalAlpha = 0.16;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = Math.max(2, stroke.size * 0.65 * scaleFactor);
      ctx.setLineDash([8 * scaleFactor, 4 * scaleFactor]);
      ctx.strokeRect(rx, ry, rw, rh);
    } else if (stroke.kind === "arrow") {
      const x1 = stroke.x1 * width;
      const y1 = stroke.y1 * height;
      const x2 = stroke.x2 * width;
      const y2 = stroke.y2 * height;
      const lw = Math.max(2.5, stroke.size * 0.75 * scaleFactor);
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.globalAlpha = 0.95;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(12, lw * 3.8);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6),
      );
      ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6),
      );
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}
