import { ImageOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ImageLightboxModal,
  ImageQuickActionBar,
  type LightboxImageItem,
} from "./ImageLightboxModal.tsx";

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

  const rawPath = attachment.path?.trim() ?? "";
  const label = attachment.name || rawPath || "image";
  const cacheKey = `${rawPath}|${workspacePath ?? ""}`;
  const cached = rawPath ? getCachedImage(cacheKey) : null;

  const [dataUrl, setDataUrl] = useState<string | null>(cached?.dataUrl ?? null);
  const [resolvedPath, setResolvedPath] = useState<string | null>(cached?.resolvedPath ?? null);
  const [failed, setFailed] = useState(false);
  const [lightboxMode, setLightboxMode] = useState<null | "view" | "annotate">(null);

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

  const lightboxItem: LightboxImageItem = {
    src: dataUrl,
    label,
    resolvedPath: resolvedPath ?? (rawPath || null),
  };

  return (
    <>
      {variant === "composer" ? (
        <div
          className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]"
          title={label}
        >
          <button
            type="button"
            onClick={() => setLightboxMode("view")}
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
              className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--bg-scrim-strong)] text-[var(--overlay-fg)] opacity-90 transition-opacity hover:opacity-100"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
      ) : (
        <div className="group relative inline-block max-w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
          <button
            type="button"
            onClick={() => setLightboxMode("view")}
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
          <ImageQuickActionBar
            item={lightboxItem}
            onAnnotate={() => setLightboxMode("annotate")}
            compact
          />
        </div>
      )}

      {lightboxMode && (
        <ImageLightboxModal
          items={[lightboxItem]}
          initialAnnotate={lightboxMode === "annotate"}
          onClose={() => setLightboxMode(null)}
        />
      )}
    </>
  );
}
