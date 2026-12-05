import type { ToolViewedImage } from "@agy-desktop/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { ImageLightboxModal, type LightboxImageItem } from "./ImageLightboxModal.tsx";

const MAX_TOOL_IMAGE_CACHE = 48;
const toolImageCache = new Map<string, { dataUrl: string; resolvedPath: string | null }>();

function getCachedToolImage(key: string) {
  const hit = toolImageCache.get(key);
  if (!hit) return null;
  toolImageCache.delete(key);
  toolImageCache.set(key, hit);
  return hit;
}

function setCachedToolImage(key: string, value: { dataUrl: string; resolvedPath: string | null }) {
  if (toolImageCache.has(key)) {
    toolImageCache.delete(key);
  } else if (toolImageCache.size >= MAX_TOOL_IMAGE_CACHE) {
    const oldest = toolImageCache.keys().next().value;
    if (oldest !== undefined) toolImageCache.delete(oldest);
  }
  toolImageCache.set(key, value);
}

export function ToolImageGalleryStrip({
  images,
  workspacePath,
}: {
  images: ReadonlyArray<ToolViewedImage>;
  workspacePath: string | null;
}) {
  const [loadedMap, setLoadedMap] = useState<
    Record<string, { dataUrl: string; resolvedPath: string | null }>
  >({});
  const inFlightKeysRef = useRef(new Set<string>());
  const failedKeysRef = useRef(new Set<string>());
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useEffect(() => {
    if (images.length === 0) return;
    let active = true;

    for (const img of images) {
      if (img.pending) continue;
      const cacheKey = `${img.path}|${workspacePath ?? ""}`;
      const hit = getCachedToolImage(cacheKey);
      if (hit) {
        setLoadedMap((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: hit }));
        continue;
      }
      if (failedKeysRef.current.has(cacheKey) || inFlightKeysRef.current.has(cacheKey)) continue;
      inFlightKeysRef.current.add(cacheKey);

      void window.agyDesktop.files
        .readImageDataUrl(img.path, workspacePath ?? null)
        .then((res) => {
          inFlightKeysRef.current.delete(cacheKey);
          if (!active) return;
          if (res.ok && res.dataUrl) {
            const entry = { dataUrl: res.dataUrl, resolvedPath: res.resolvedPath ?? null };
            setCachedToolImage(cacheKey, entry);
            setLoadedMap((prev) => ({ ...prev, [cacheKey]: entry }));
          } else {
            failedKeysRef.current.add(cacheKey);
          }
        })
        .catch(() => {
          inFlightKeysRef.current.delete(cacheKey);
          failedKeysRef.current.add(cacheKey);
        });
    }

    return () => {
      active = false;
    };
  }, [images, workspacePath]);

  const { renderItems, lightboxItems } = useMemo(() => {
    const items: Array<
      | { kind: "pending"; key: string; label: string }
      | {
          kind: "loaded";
          key: string;
          label: string;
          dataUrl: string;
          lightboxIdx: number;
        }
    > = [];
    const lbItems: LightboxImageItem[] = [];

    for (const img of images) {
      const cacheKey = `${img.path}|${workspacePath ?? ""}`;
      if (img.pending) {
        items.push({ kind: "pending", key: `pending:${img.path}`, label: img.label });
        continue;
      }
      const loaded = loadedMap[cacheKey] ?? getCachedToolImage(cacheKey);
      if (loaded) {
        const idx = lbItems.length;
        lbItems.push({
          src: loaded.dataUrl,
          label: img.label,
          resolvedPath: loaded.resolvedPath ?? img.path,
        });
        items.push({
          kind: "loaded",
          key: cacheKey,
          label: img.label,
          dataUrl: loaded.dataUrl,
          lightboxIdx: idx,
        });
      }
    }
    return { renderItems: items, lightboxItems: lbItems };
  }, [images, loadedMap, workspacePath]);

  if (renderItems.length === 0) return null;

  return (
    <>
      <div className="mt-2 ml-1.5 flex flex-wrap items-start gap-2 px-0.5" data-tool-image-gallery>
        {renderItems.map((item) =>
          item.kind === "pending" ? (
            <div
              key={item.key}
              role="status"
              title={item.label}
              aria-label={item.label}
              className="h-[144px] w-[96px] shrink-0 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            />
          ) : (
            <button
              key={item.key}
              type="button"
              title={item.label}
              onClick={() => setLightboxIndex(item.lightboxIdx)}
              className="group relative cursor-zoom-in overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xs transition hover:border-[var(--border-strong)] hover:shadow-sm"
            >
              <img
                src={item.dataUrl}
                alt={item.label}
                loading="lazy"
                decoding="async"
                className="block max-h-[168px] max-w-[260px] w-auto object-contain"
              />
            </button>
          ),
        )}
      </div>

      {lightboxIndex !== null && lightboxItems.length > 0 && (
        <ImageLightboxModal
          items={lightboxItems}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}
