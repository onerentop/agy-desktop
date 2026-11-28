import { FolderOpen, ImageOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

const MAX_CACHE_ENTRIES = 32;
const imageDataUrlCache = new Map<string, { dataUrl: string; resolvedPath: string | null }>();

function getCachedImage(key: string) {
  const hit = imageDataUrlCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  imageDataUrlCache.delete(key);
  imageDataUrlCache.set(key, hit);
  return hit;
}

function setCachedImage(key: string, value: { dataUrl: string; resolvedPath: string | null }) {
  if (imageDataUrlCache.has(key)) {
    imageDataUrlCache.delete(key);
  } else if (imageDataUrlCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = imageDataUrlCache.keys().next().value;
    if (oldest !== undefined) imageDataUrlCache.delete(oldest);
  }
  imageDataUrlCache.set(key, value);
}

export interface AttachmentPreviewItem {
  name?: string;
  type?: string;
  path?: string;
  mimeType?: string;
}

export function ImageAttachmentThumb({
  attachment,
  workspacePath,
  variant,
  onRemove,
}: {
  attachment: AttachmentPreviewItem;
  workspacePath?: string | null;
  variant: "bubble" | "composer";
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const pushLightbox = useAppStore((s) => s.pushLightbox);
  const popLightbox = useAppStore((s) => s.popLightbox);

  const rawPath = attachment.path?.trim() ?? "";
  const label = attachment.name || rawPath || "image";
  const cacheKey = `${rawPath}|${workspacePath ?? ""}`;
  const cached = rawPath ? getCachedImage(cacheKey) : null;

  const [dataUrl, setDataUrl] = useState<string | null>(cached?.dataUrl ?? null);
  const [resolvedPath, setResolvedPath] = useState<string | null>(cached?.resolvedPath ?? null);
  const [failed, setFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!rawPath) {
      setDataUrl(null);
      setFailed(true);
      return;
    }
    const hit = getCachedImage(cacheKey);
    if (hit) {
      setDataUrl(hit.dataUrl);
      setResolvedPath(hit.resolvedPath);
      setFailed(false);
      return;
    }
    let active = true;
    setFailed(false);
    void window.agyDesktop.files
      .readImageDataUrl(rawPath, workspacePath ?? null)
      .then((res) => {
        if (!active) return;
        if (res.ok && res.dataUrl) {
          const entry = { dataUrl: res.dataUrl, resolvedPath: res.resolvedPath ?? null };
          setCachedImage(cacheKey, entry);
          setDataUrl(entry.dataUrl);
          setResolvedPath(entry.resolvedPath);
          setFailed(false);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [cacheKey, rawPath, workspacePath]);

  useEffect(() => {
    if (!zoomed) return;
    pushLightbox();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setZoomed(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      popLightbox();
    };
  }, [zoomed, pushLightbox, popLightbox]);

  if (failed || !dataUrl) {
    return (
      <span
        title={rawPath || label}
        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
      >
        {failed ? <ImageOff className="h-3 w-3 shrink-0 opacity-70" /> : <span>🖼</span>}
        <span className="max-w-[180px] truncate">{label}</span>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="ml-0.5 hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </span>
    );
  }

  return (
    <>
      {variant === "composer" ? (
        <div
          className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]"
          title={label}
        >
          <button
            type="button"
            onClick={() => setZoomed(true)}
            className="block h-full w-full cursor-zoom-in border-0 bg-transparent p-0"
          >
            <img
              src={dataUrl}
              alt={label}
              onError={() => setFailed(true)}
              className="h-full w-full object-cover"
            />
          </button>
          {onRemove && (
            <button
              type="button"
              onClick={(ev) => {
                ev.stopPropagation();
                onRemove();
              }}
              title={t("remove")}
              className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-white opacity-90 transition-opacity hover:bg-black"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
      ) : (
        <div className="group relative inline-block max-w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
          <button
            type="button"
            onClick={() => setZoomed(true)}
            title={label}
            className="block cursor-zoom-in border-0 bg-transparent p-0 text-left"
          >
            <img
              src={dataUrl}
              alt={label}
              loading="lazy"
              decoding="async"
              onError={() => setFailed(true)}
              className="block max-h-[220px] max-w-[300px] object-contain"
            />
          </button>
          {resolvedPath && (
            <button
              type="button"
              onClick={(ev) => {
                ev.stopPropagation();
                void window.agyDesktop.projects.revealInFolder(resolvedPath);
              }}
              title={resolvedPath}
              className="absolute right-1.5 top-1.5 inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 p-1 text-[var(--text-secondary)] opacity-0 backdrop-blur-sm transition-opacity hover:text-[var(--text-primary)] group-hover:opacity-100"
            >
              <FolderOpen className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={label}
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
        >
          <button
            type="button"
            aria-label={t("close")}
            onClick={() => setZoomed(false)}
            className="fixed inset-0 bg-black/75 backdrop-blur-[2px]"
          />
          <div className="relative z-10 flex max-h-[92vh] max-w-[92vw] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-4 py-2 text-xs">
              <span className="truncate font-medium text-[var(--text-primary)]">{label}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                {resolvedPath && (
                  <button
                    type="button"
                    onClick={() => void window.agyDesktop.projects.revealInFolder(resolvedPath)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <FolderOpen className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setZoomed(false)}
                  className="inline-flex items-center rounded-md border border-[var(--border-subtle)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center overflow-auto bg-[var(--bg-sidebar)] p-4">
              <img src={dataUrl} alt={label} className="max-h-[80vh] max-w-[86vw] object-contain" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
