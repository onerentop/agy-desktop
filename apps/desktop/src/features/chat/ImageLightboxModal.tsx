import type { AttachmentInput } from "@agy-desktop/shared";
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  ImagePlus,
  Paintbrush,
  RotateCcw,
  RotateCw,
  Send,
  Square,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  type AnnotationStroke,
  type AnnotationToolKind,
  buildAnnotatedImagePrompt,
  clampZoom,
  normalizeRotation,
  renderAnnotationsToCanvas,
  stepZoom,
} from "../../lib/imageControlUtils.ts";
import { useAppStore } from "../../stores/appStore.ts";

export interface LightboxImageItem {
  src: string;
  label: string;
  resolvedPath?: string | null;
}

const ANNOTATION_COLORS = ["#ff4d4f", "#ff8549", "#3b82f6", "#40c977"] as const; // design-lint-ignore: canvas ink palette
const ANNOTATION_SIZES = [
  { label: "S", value: 4 },
  { label: "M", value: 8 },
  { label: "L", value: 14 },
] as const;

/**
 * Converts a remote URL or data URL into a `data:image/png;base64,...` string using an offscreen
 * canvas if needed, so copy/save/annotate work seamlessly for both local and remote images.
 */
async function ensureDataUrl(src: string): Promise<string> {
  if (/^data:image\//i.test(src.trim())) return src.trim();
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Failed to load image for export"));
    el.src = src;
  });
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width || 1;
  canvas.height = img.naturalHeight || img.height || 1;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL("image/png");
}

function extractBase64FromDataUrl(
  dataUrl: string,
): { mimeType: string; dataBase64: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  return {
    mimeType: match[1] ?? "image/png",
    dataBase64: (match[2] ?? "").replace(/\s+/g, ""),
  };
}

export async function copyImageSrcToClipboard(src: string): Promise<boolean> {
  const dataUrl = await ensureDataUrl(src);
  if (window.agyDesktop?.files?.copyImageDataUrl) {
    const res = await window.agyDesktop.files.copyImageDataUrl(dataUrl);
    return Boolean(res.ok);
  }
  return false;
}

export async function saveImageSrcToFile(
  src: string,
  defaultName?: string,
): Promise<{ ok: boolean; savedPath?: string; canceled?: boolean; error?: string }> {
  const dataUrl = await ensureDataUrl(src);
  if (window.agyDesktop?.files?.saveImageAs) {
    return await window.agyDesktop.files.saveImageAs({ dataUrl, defaultName });
  }
  return { ok: false, error: "Save API unavailable" };
}

export async function createReferenceAttachmentFromImage(
  item: LightboxImageItem,
): Promise<AttachmentInput> {
  if (item.resolvedPath) {
    const ext = item.resolvedPath.split(".").pop()?.toLowerCase() ?? "png";
    const mime =
      ext === "jpg" || ext === "jpeg"
        ? "image/jpeg"
        : ext === "webp"
          ? "image/webp"
          : ext === "gif"
            ? "image/gif"
            : "image/png";
    return {
      type: "image",
      name: item.label || item.resolvedPath.split(/[/\\]/).pop() || "reference.png",
      path: item.resolvedPath,
      mimeType: mime,
    };
  }
  const dataUrl = await ensureDataUrl(item.src);
  const parsed = extractBase64FromDataUrl(dataUrl);
  if (!parsed) throw new Error("Unable to encode reference image");
  return await window.agyDesktop.agent.savePastedImage({
    dataBase64: parsed.dataBase64,
    mimeType: parsed.mimeType,
    name: item.label || "reference.png",
  });
}

export function ImageQuickActionBar({
  item,
  onAnnotate,
  compact = false,
}: {
  item: LightboxImageItem;
  onAnnotate?: () => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const attachImageToActiveDraft = useAppStore((s) => s.attachImageToActiveDraft);
  const showToast = useAppStore((s) => s.showToast);
  const [copied, setCopied] = useState(false);

  const handleCopy = async (ev: React.MouseEvent) => {
    ev.stopPropagation();
    try {
      const ok = await copyImageSrcToClipboard(item.src);
      if (ok) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
        showToast(t("imgCopied"), "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleSave = async (ev: React.MouseEvent) => {
    ev.stopPropagation();
    try {
      const res = await saveImageSrcToFile(item.src, item.label);
      if (res.ok && res.savedPath) {
        showToast(t("imgSavedToast", { path: res.savedPath }), "success");
      } else if (!res.canceled && res.error) {
        showToast(res.error, "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleUseRef = async (ev: React.MouseEvent) => {
    ev.stopPropagation();
    try {
      const att = await createReferenceAttachmentFromImage(item);
      attachImageToActiveDraft(att);
      showToast(t("imgAttachedRefToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const btnCls =
    "inline-flex items-center justify-center rounded-md p-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";

  return (
    <div
      className={`absolute right-1.5 top-1.5 z-10 inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)]/92 shadow-sm backdrop-blur-md transition-opacity ${
        compact
          ? "p-0.5 opacity-0 group-hover:opacity-100"
          : "p-0.5 opacity-0 group-hover:opacity-100"
      }`}
    >
      <button
        type="button"
        onClick={(ev) => void handleCopy(ev)}
        title={t("imgCopy")}
        className={btnCls}
      >
        {copied ? (
          <Check className="h-3 w-3 text-[var(--status-success)]" />
        ) : (
          <Copy className="h-3 w-3" />
        )}
      </button>
      <button
        type="button"
        onClick={(ev) => void handleSave(ev)}
        title={t("imgSaveAs")}
        className={btnCls}
      >
        <Download className="h-3 w-3" />
      </button>
      <button
        type="button"
        onClick={(ev) => void handleUseRef(ev)}
        title={t("imgUseAsReference")}
        className={btnCls}
      >
        <ImagePlus className="h-3 w-3" />
      </button>
      {onAnnotate && (
        <button
          type="button"
          onClick={(ev) => {
            ev.stopPropagation();
            onAnnotate();
          }}
          title={t("imgAnnotate")}
          className={btnCls}
        >
          <Paintbrush className="h-3 w-3" />
        </button>
      )}
      {item.resolvedPath && (
        <button
          type="button"
          onClick={(ev) => {
            ev.stopPropagation();
            if (item.resolvedPath) {
              void window.agyDesktop.projects.revealInFolder(item.resolvedPath);
            }
          }}
          title={item.resolvedPath}
          className={btnCls}
        >
          <FolderOpen className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

export function ImageLightboxModal({
  items,
  initialIndex = 0,
  initialAnnotate = false,
  onClose,
}: {
  items: LightboxImageItem[];
  initialIndex?: number;
  initialAnnotate?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const pushLightbox = useAppStore((s) => s.pushLightbox);
  const popLightbox = useAppStore((s) => s.popLightbox);
  const attachImageToActiveDraft = useAppStore((s) => s.attachImageToActiveDraft);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const locale = useAppStore((s) => s.config.locale);
  const showToast = useAppStore((s) => s.showToast);

  const safeInitial = Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1));
  const [index, setIndex] = useState(safeInitial);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const [copied, setCopied] = useState(false);

  // Annotation / visual markup state
  const [annotateMode, setAnnotateMode] = useState(initialAnnotate);
  const [tool, setTool] = useState<AnnotationToolKind>("brush");
  const [color, setColor] = useState<string>(ANNOTATION_COLORS[0]);
  const [brushSize, setBrushSize] = useState<number>(ANNOTATION_SIZES[1].value);
  const [strokes, setStrokes] = useState<AnnotationStroke[]>([]);
  const [draftStroke, setDraftStroke] = useState<AnnotationStroke | null>(null);
  const [instruction, setInstruction] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const currentItem = items[index] ?? items[0];
  const hasMultiple = items.length > 1;

  const resetView = useCallback(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, []);

  const switchIndex = useCallback(
    (nextIdx: number) => {
      if (items.length <= 1) return;
      const wrapped = ((nextIdx % items.length) + items.length) % items.length;
      setIndex(wrapped);
      setNaturalDims(null);
      setStrokes([]);
      setDraftStroke(null);
      resetView();
    },
    [items.length, resetView],
  );

  useEffect(() => {
    pushLightbox();
    const onKey = (ev: KeyboardEvent) => {
      const targetTag = (ev.target as HTMLElement | null)?.tagName?.toLowerCase();
      const isTyping = targetTag === "input" || targetTag === "textarea";
      if (ev.key === "Escape") {
        ev.preventDefault();
        if (annotateMode && !isTyping) {
          setAnnotateMode(false);
        } else {
          onClose();
        }
        return;
      }
      if (isTyping) return;
      if (ev.key === "ArrowLeft" && hasMultiple && !annotateMode) {
        ev.preventDefault();
        switchIndex(index - 1);
      } else if (ev.key === "ArrowRight" && hasMultiple && !annotateMode) {
        ev.preventDefault();
        switchIndex(index + 1);
      } else if ((ev.key === "+" || ev.key === "=") && !annotateMode) {
        ev.preventDefault();
        setZoom((z) => stepZoom(z, "in"));
      } else if (ev.key === "-" && !annotateMode) {
        ev.preventDefault();
        setZoom((z) => stepZoom(z, "out"));
      } else if (ev.key === "0" && !annotateMode) {
        ev.preventDefault();
        resetView();
      } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z" && annotateMode) {
        ev.preventDefault();
        setStrokes((prev) => prev.slice(0, -1));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      popLightbox();
    };
  }, [
    annotateMode,
    hasMultiple,
    index,
    onClose,
    popLightbox,
    pushLightbox,
    resetView,
    switchIndex,
  ]);

  // Sync overlay canvas pixel dimensions & redraw annotations whenever strokes change
  useEffect(() => {
    if (!annotateMode) return;
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const syncAndDraw = () => {
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const all = draftStroke ? [...strokes, draftStroke] : strokes;
      renderAnnotationsToCanvas(ctx, canvas.width, canvas.height, all);
    };
    syncAndDraw();
    const ro = new ResizeObserver(syncAndDraw);
    ro.observe(img);
    return () => ro.disconnect();
  }, [annotateMode, strokes, draftStroke]);

  if (!currentItem) return null;

  const getNormalizedPoint = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.min(1, Math.max(0, (ev.clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handleCanvasPointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    ev.currentTarget.setPointerCapture(ev.pointerId);
    const pt = getNormalizedPoint(ev);
    if (tool === "brush") {
      setDraftStroke({ kind: "brush", color, size: brushSize, points: [pt] });
    } else if (tool === "rect") {
      setDraftStroke({
        kind: "rect",
        color,
        size: brushSize,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
      });
    } else {
      setDraftStroke({
        kind: "arrow",
        color,
        size: brushSize,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
      });
    }
  };

  const handleCanvasPointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draftStroke) return;
    const pt = getNormalizedPoint(ev);
    if (draftStroke.kind === "brush") {
      setDraftStroke({ ...draftStroke, points: [...draftStroke.points, pt] });
    } else {
      setDraftStroke({ ...draftStroke, x2: pt.x, y2: pt.y });
    }
  };

  const handleCanvasPointerUp = () => {
    if (!draftStroke) return;
    setStrokes((prev) => [...prev, draftStroke]);
    setDraftStroke(null);
  };

  const exportAnnotatedDataUrl = async (): Promise<string> => {
    const imgEl = imgRef.current;
    const baseDataUrl = await ensureDataUrl(currentItem.src);
    const loadedImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to render image for annotation export"));
      el.src = baseDataUrl;
    });
    const outW = loadedImg.naturalWidth || imgEl?.naturalWidth || 1024;
    const outH = loadedImg.naturalHeight || imgEl?.naturalHeight || 1024;
    const offscreen = document.createElement("canvas");
    offscreen.width = outW;
    offscreen.height = outH;
    const ctx = offscreen.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    ctx.drawImage(loadedImg, 0, 0, outW, outH);
    renderAnnotationsToCanvas(ctx, outW, outH, strokes);
    return offscreen.toDataURL("image/png");
  };

  const exportAnnotatedPng = async (): Promise<{ dataBase64: string; mimeType: string }> => {
    const dataUrl = await exportAnnotatedDataUrl();
    const parsed = extractBase64FromDataUrl(dataUrl);
    if (!parsed) throw new Error("Failed to encode annotated image");
    return parsed;
  };

  const getActiveExportTarget = async (): Promise<{ src: string; fileName: string }> => {
    const baseName = currentItem.label.replace(/\.[^.]+$/, "") || "image";
    if (annotateMode && strokes.length > 0) {
      return {
        src: await exportAnnotatedDataUrl(),
        fileName: `${baseName}-annotated.png`,
      };
    }
    return {
      src: currentItem.src,
      fileName: currentItem.label,
    };
  };

  const handleCommitAnnotation = async (sendImmediately: boolean) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const { dataBase64, mimeType } = await exportAnnotatedPng();
      const annotatedAttachment = await window.agyDesktop.agent.savePastedImage({
        dataBase64,
        mimeType,
        name: `annotated-${currentItem.label.replace(/\.[^.]+$/, "") || "image"}.png`,
      });
      const attachmentsToUse: AttachmentInput[] = [];
      let hasOriginal = false;
      try {
        const origAtt = await createReferenceAttachmentFromImage(currentItem);
        attachmentsToUse.push(origAtt);
        hasOriginal = true;
      } catch {
        // Proceed with annotated composite only if original couldn't be re-attached
      }
      attachmentsToUse.push(annotatedAttachment);

      const promptText = buildAnnotatedImagePrompt(instruction, hasOriginal, locale);
      if (sendImmediately && activeSessionId) {
        const res = await window.agyDesktop.agent.sendPrompt({
          sessionId: activeSessionId,
          text: promptText,
          attachments: attachmentsToUse,
        });
        await refreshActiveTranscript();
        showToast(res.queued ? t("promptQueued") : t("imgAnnotateSentToast"), "success");
        onClose();
      } else {
        for (const att of attachmentsToUse) {
          attachImageToActiveDraft(att);
        }
        insertComposerText(promptText);
        showToast(t("imgAnnotateFilledToast"), "success");
        onClose();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const toolbarBtn =
    "inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40";

  const dialogContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={currentItem.label}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={onClose}
        className="fixed inset-0 bg-[var(--bg-scrim-strong)] backdrop-blur-[3px]"
      />
      <div className="relative z-10 flex h-[92vh] w-[92vw] max-w-[1280px] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Top Toolbar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="max-w-[220px] truncate font-medium text-[var(--text-primary)]">
              {currentItem.label}
            </span>
            {naturalDims && (
              <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                {naturalDims.w} × {naturalDims.h}
              </span>
            )}
            {hasMultiple && (
              <span className="shrink-0 font-mono text-[11px] text-[var(--text-secondary)]">
                {index + 1} / {items.length}
              </span>
            )}
          </div>

          {/* Center Zoom / Rotate Controls */}
          {!annotateMode && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                title={t("imgZoomOut")}
                onClick={() => setZoom((z) => stepZoom(z, "out"))}
                className={toolbarBtn}
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title={t("imgZoomReset")}
                onClick={resetView}
                className={`${toolbarBtn} min-w-[50px] justify-center font-mono`}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                title={t("imgZoomIn")}
                onClick={() => setZoom((z) => stepZoom(z, "in"))}
                className={toolbarBtn}
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title={t("imgRotateLeft")}
                onClick={() => setRotation((r) => normalizeRotation(r - 90))}
                className={toolbarBtn}
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title={t("imgRotateRight")}
                onClick={() => setRotation((r) => normalizeRotation(r + 90))}
                className={toolbarBtn}
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Right Action Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setAnnotateMode((v) => {
                  const next = !v;
                  if (next) resetView();
                  return next;
                });
              }}
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                annotateMode
                  ? "border-[var(--status-running)]/60 bg-[var(--status-running)]/15 text-[var(--status-running)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              }`}
            >
              <Paintbrush className="h-3.5 w-3.5" />
              <span>{annotateMode ? t("imgAnnotateExit") : t("imgAnnotate")}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const target = await getActiveExportTarget();
                  const att =
                    annotateMode && strokes.length > 0
                      ? await createReferenceAttachmentFromImage({
                          src: target.src,
                          label: target.fileName,
                          resolvedPath: null,
                        })
                      : await createReferenceAttachmentFromImage(currentItem);
                  attachImageToActiveDraft(att);
                  showToast(t("imgAttachedRefToast"), "success");
                  onClose();
                })().catch((err) =>
                  showToast(err instanceof Error ? err.message : String(err), "error"),
                );
              }}
              title={t("imgUseAsReference")}
              className={toolbarBtn}
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("imgUseAsReference")}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void getActiveExportTarget()
                  .then((target) => copyImageSrcToClipboard(target.src))
                  .then((ok) => {
                    if (ok) {
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1500);
                      showToast(t("imgCopied"), "success");
                    }
                  })
                  .catch((err) =>
                    showToast(err instanceof Error ? err.message : String(err), "error"),
                  );
              }}
              title={t("imgCopy")}
              className={toolbarBtn}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">{copied ? t("copied") : t("imgCopy")}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void getActiveExportTarget()
                  .then((target) => saveImageSrcToFile(target.src, target.fileName))
                  .then((res) => {
                    if (res.ok && res.savedPath) {
                      showToast(t("imgSavedToast", { path: res.savedPath }), "success");
                    } else if (!res.canceled && res.error) {
                      showToast(res.error, "error");
                    }
                  })
                  .catch((err) =>
                    showToast(err instanceof Error ? err.message : String(err), "error"),
                  );
              }}
              title={t("imgSaveAs")}
              className={toolbarBtn}
            >
              <Download className="h-3.5 w-3.5" />
            </button>

            {currentItem.resolvedPath && (
              <button
                type="button"
                onClick={() => {
                  if (currentItem.resolvedPath) {
                    void window.agyDesktop.projects.revealInFolder(currentItem.resolvedPath);
                  }
                }}
                title={currentItem.resolvedPath}
                className={toolbarBtn}
              >
                <FolderOpen className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={t("close")}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Annotation Sub-Toolbar */}
        {annotateMode && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3.5 py-1.5 text-xs">
            <div className="flex items-center gap-1.5">
              {(
                [
                  ["brush", t("imgToolBrush"), Paintbrush],
                  ["rect", t("imgToolRect"), Square],
                  ["arrow", t("imgToolArrow"), ArrowUpRight],
                ] as const
              ).map(([kind, label, Icon]) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setTool(kind)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] ${
                    tool === kind
                      ? "border-[var(--status-running)]/60 bg-[var(--status-running)]/15 font-medium text-[var(--status-running)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{label}</span>
                </button>
              ))}

              <span className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />

              {ANNOTATION_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={c}
                  onClick={() => setColor(c)}
                  style={{ backgroundColor: c }}
                  className={`h-4 w-4 rounded-full transition-transform ${
                    color === c ? "scale-125 ring-2 ring-white/80" : "opacity-75 hover:opacity-100"
                  }`}
                />
              ))}

              <span className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />

              {ANNOTATION_SIZES.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setBrushSize(s.value)}
                  className={`h-6 w-6 rounded-md border font-mono text-[10.5px] ${
                    brushSize === s.value
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                className={toolbarBtn}
              >
                <Undo2 className="h-3 w-3" />
                <span>{t("imgUndo")}</span>
              </button>
              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={() => setStrokes([])}
                className={toolbarBtn}
              >
                <Trash2 className="h-3 w-3" />
                <span>{t("imgClear")}</span>
              </button>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Pan/zoom image canvas viewport */}
        <div
          onWheel={(ev) => {
            if (annotateMode) return;
            ev.preventDefault();
            setZoom((z) => clampZoom(z + (ev.deltaY < 0 ? 0.15 : -0.15)));
          }}
          onPointerDown={(ev) => {
            if (annotateMode || zoom <= 1) return;
            setDragging(true);
            dragStartRef.current = {
              x: ev.clientX,
              y: ev.clientY,
              panX: pan.x,
              panY: pan.y,
            };
          }}
          onPointerMove={(ev) => {
            if (!dragging || !dragStartRef.current) return;
            setPan({
              x: dragStartRef.current.panX + (ev.clientX - dragStartRef.current.x),
              y: dragStartRef.current.panY + (ev.clientY - dragStartRef.current.y),
            });
          }}
          onPointerUp={() => {
            setDragging(false);
            dragStartRef.current = null;
          }}
          onPointerLeave={() => {
            setDragging(false);
            dragStartRef.current = null;
          }}
          onDoubleClick={() => {
            if (annotateMode) return;
            if (zoom === 1) {
              setZoom(2);
            } else {
              resetView();
            }
          }}
          className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[var(--bg-sidebar)] p-4 select-none ${
            !annotateMode && zoom > 1 ? (dragging ? "cursor-grabbing" : "cursor-grab") : ""
          }`}
        >
          {hasMultiple && !annotateMode && (
            <>
              <button
                type="button"
                aria-label={t("imgPrev")}
                onClick={(ev) => {
                  ev.stopPropagation();
                  switchIndex(index - 1);
                }}
                className="absolute left-3 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/90 text-[var(--text-primary)] shadow-md backdrop-blur-sm hover:bg-[var(--bg-elevated)]"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label={t("imgNext")}
                onClick={(ev) => {
                  ev.stopPropagation();
                  switchIndex(index + 1);
                }}
                className="absolute right-3 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/90 text-[var(--text-primary)] shadow-md backdrop-blur-sm hover:bg-[var(--bg-elevated)]"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          <div
            className="relative inline-flex max-h-full max-w-full items-center justify-center"
            style={
              annotateMode
                ? undefined
                : {
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                    transition: dragging ? "none" : "transform 120ms ease-out",
                  }
            }
          >
            <img
              ref={imgRef}
              src={currentItem.src}
              alt={currentItem.label}
              draggable={false}
              onLoad={(ev) => {
                const el = ev.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setNaturalDims({ w: el.naturalWidth, h: el.naturalHeight });
                }
              }}
              className={`block object-contain ${
                annotateMode
                  ? "max-h-[calc(92vh-195px)] max-w-[84vw]"
                  : "max-h-[calc(92vh-96px)] max-w-[84vw]"
              }`}
            />
            {annotateMode && (
              <canvas
                ref={canvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={handleCanvasPointerUp}
                className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
              />
            )}
          </div>
        </div>

        {/* Annotation Bottom Prompt Bar */}
        {annotateMode && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
            <input
              type="text"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleCommitAnnotation(true);
                }
              }}
              placeholder={t("imgAnnotatePlaceholder")}
              className="min-w-[220px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
            />
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleCommitAnnotation(false)}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              {t("imgAnnotateFill")}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleCommitAnnotation(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{t("imgAnnotateSend")}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(dialogContent, document.body)
    : dialogContent;
}
