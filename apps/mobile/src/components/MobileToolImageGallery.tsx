import type { ToolViewedImage } from "@agy-desktop/shared";
import { ChevronLeft, ChevronRight, ImageOff, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMobileStore } from "../stores/mobileStore.ts";

const MAX_MOBILE_TOOL_IMAGE_CACHE = 48;
const mobileToolImageCache = new Map<string, { dataUrl: string; fileName: string }>();

function getCachedMobileToolImage(key: string) {
  const hit = mobileToolImageCache.get(key);
  if (!hit) return null;
  mobileToolImageCache.delete(key);
  mobileToolImageCache.set(key, hit);
  return hit;
}

function setCachedMobileToolImage(key: string, value: { dataUrl: string; fileName: string }) {
  if (mobileToolImageCache.has(key)) {
    mobileToolImageCache.delete(key);
  } else if (mobileToolImageCache.size >= MAX_MOBILE_TOOL_IMAGE_CACHE) {
    const oldest = mobileToolImageCache.keys().next().value;
    if (oldest !== undefined) mobileToolImageCache.delete(oldest);
  }
  mobileToolImageCache.set(key, value);
}

export function MobileToolImageGallery({
  images,
  sessionId,
  align = "start",
  showFailedFallback = false,
}: {
  images: ReadonlyArray<ToolViewedImage>;
  sessionId: string | null;
  align?: "start" | "end";
  showFailedFallback?: boolean;
}) {
  const supportsToolImages = useMobileStore((s) => Boolean(s.capabilities.toolImages));
  const readSessionImage = useMobileStore((s) => s.readSessionImage);

  const [loadedMap, setLoadedMap] = useState<Record<string, { dataUrl: string; fileName: string }>>(
    {},
  );
  const [failedMap, setFailedMap] = useState<Record<string, boolean>>({});
  const [retryTick, setRetryTick] = useState(0);
  const inFlightKeysRef = useRef(new Set<string>());
  const failedKeysRef = useRef(new Set<string>());
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const handleRetry = useCallback((cacheKey: string) => {
    failedKeysRef.current.delete(cacheKey);
    setFailedMap((prev) => {
      if (!prev[cacheKey]) return prev;
      const next = { ...prev };
      delete next[cacheKey];
      return next;
    });
    setRetryTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!supportsToolImages || !sessionId || images.length === 0) return;
    let active = true;

    for (const img of images) {
      if (img.pending) continue;
      const cacheKey = `${sessionId}|${img.path}`;
      const hit = getCachedMobileToolImage(cacheKey);
      if (hit) {
        setLoadedMap((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: hit }));
        continue;
      }
      if (failedKeysRef.current.has(cacheKey) || inFlightKeysRef.current.has(cacheKey)) continue;
      inFlightKeysRef.current.add(cacheKey);

      void readSessionImage(img.path, sessionId)
        .then((res) => {
          inFlightKeysRef.current.delete(cacheKey);
          if (!active) return;
          if (res.ok && res.dataUrl) {
            const entry = {
              dataUrl: res.dataUrl,
              fileName: res.fileName || img.label,
            };
            setCachedMobileToolImage(cacheKey, entry);
            setLoadedMap((prev) => ({ ...prev, [cacheKey]: entry }));
          } else {
            failedKeysRef.current.add(cacheKey);
            setFailedMap((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: true }));
          }
        })
        .catch(() => {
          inFlightKeysRef.current.delete(cacheKey);
          failedKeysRef.current.add(cacheKey);
          setFailedMap((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: true }));
        });
    }

    return () => {
      active = false;
    };
  }, [supportsToolImages, sessionId, images, readSessionImage, retryTick]);

  const { renderItems, lightboxItems } = useMemo(() => {
    if (!supportsToolImages || !sessionId) {
      if (!showFailedFallback || images.length === 0) {
        return { renderItems: [], lightboxItems: [] };
      }
      return {
        renderItems: images.map((img) => ({
          kind: "failed" as const,
          key: `fallback:${img.path}`,
          cacheKey: `${sessionId ?? ""}|${img.path}`,
          label: img.label,
          canRetry: false,
        })),
        lightboxItems: [],
      };
    }
    const items: Array<
      | { kind: "pending"; key: string; label: string }
      | { kind: "failed"; key: string; cacheKey: string; label: string; canRetry: boolean }
      | {
          kind: "loaded";
          key: string;
          label: string;
          dataUrl: string;
          lightboxIdx: number;
        }
    > = [];
    const lbItems: Array<{ dataUrl: string; label: string }> = [];

    for (const img of images) {
      const cacheKey = `${sessionId}|${img.path}`;
      if (img.pending) {
        items.push({ kind: "pending", key: `pending:${img.path}`, label: img.label });
        continue;
      }
      const loaded = loadedMap[cacheKey] ?? getCachedMobileToolImage(cacheKey);
      if (loaded) {
        const idx = lbItems.length;
        lbItems.push({
          dataUrl: loaded.dataUrl,
          label: loaded.fileName || img.label,
        });
        items.push({
          kind: "loaded",
          key: cacheKey,
          label: img.label,
          dataUrl: loaded.dataUrl,
          lightboxIdx: idx,
        });
      } else if (failedMap[cacheKey] || failedKeysRef.current.has(cacheKey)) {
        if (showFailedFallback) {
          items.push({
            kind: "failed",
            key: `failed:${cacheKey}`,
            cacheKey,
            label: img.label,
            canRetry: true,
          });
        }
      } else {
        items.push({ kind: "pending", key: `loading:${cacheKey}`, label: img.label });
      }
    }
    return { renderItems: items, lightboxItems: lbItems };
  }, [supportsToolImages, sessionId, images, loadedMap, failedMap, showFailedFallback]);

  useEffect(() => {
    if (lightboxIndex === null || lightboxItems.length === 0) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setLightboxIndex(null);
      } else if (event.key === "ArrowLeft" && lightboxItems.length > 1) {
        event.preventDefault();
        setLightboxIndex((prev) =>
          prev === null ? null : (prev - 1 + lightboxItems.length) % lightboxItems.length,
        );
      } else if (event.key === "ArrowRight" && lightboxItems.length > 1) {
        event.preventDefault();
        setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % lightboxItems.length));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [lightboxIndex, lightboxItems.length]);

  if (renderItems.length === 0) return null;

  const activeLightboxItem =
    lightboxIndex !== null && lightboxItems[lightboxIndex] ? lightboxItems[lightboxIndex] : null;
  const isMultiGrid = renderItems.length > 1;

  return (
    <>
      <div
        className={
          isMultiGrid
            ? align === "end"
              ? "mt-1 ml-auto grid w-full max-w-[85%] grid-cols-2 gap-2.5 sm:grid-cols-3"
              : "mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-3"
            : align === "end"
              ? "mt-1 flex flex-wrap items-start justify-end gap-2"
              : "mt-2 ml-1 flex flex-wrap items-start gap-2"
        }
      >
        {renderItems.map((item) =>
          item.kind === "pending" ? (
            <div
              key={item.key}
              role="status"
              title={item.label}
              aria-label={item.label}
              className={
                isMultiGrid
                  ? "h-[158px] w-full animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                  : "h-[156px] w-[116px] shrink-0 animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
              }
            />
          ) : item.kind === "failed" ? (
            item.canRetry ? (
              <button
                key={item.key}
                type="button"
                title={`${item.label}（点击重试加载）`}
                onClick={() => handleRetry(item.cacheKey)}
                className="inline-flex max-w-[240px] items-center gap-1.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-secondary)] shadow-[var(--shadow-card)] transition active:scale-[0.98]"
              >
                <ImageOff className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <span className="min-w-0 truncate">{item.label}</span>
                <RefreshCw className="ml-0.5 h-3 w-3 shrink-0 text-[var(--accent-brand)]" />
                <span className="shrink-0 text-[10.5px] font-medium text-[var(--accent-brand)]">
                  重试
                </span>
              </button>
            ) : (
              <span
                key={item.key}
                title={item.label}
                className="inline-flex max-w-[240px] items-center gap-1.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-secondary)] shadow-[var(--shadow-card)]"
              >
                <ImageOff className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <span className="min-w-0 truncate">{item.label}</span>
              </span>
            )
          ) : isMultiGrid ? (
            <button
              key={item.key}
              type="button"
              title={item.label}
              onClick={() => setLightboxIndex(item.lightboxIdx)}
              className="flex flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-left shadow-[var(--shadow-card)] transition active:scale-[0.98]"
            >
              <div className="flex h-[132px] w-full items-center justify-center bg-[var(--bg-subtle)] p-1">
                <img
                  src={item.dataUrl}
                  alt={item.label}
                  loading="lazy"
                  decoding="async"
                  className="max-h-full max-w-full object-contain"
                />
              </div>
              <span className="w-full truncate border-t border-[var(--border-hairline)] px-2 py-1 text-[10.5px] text-[var(--text-secondary)]">
                {item.label}
              </span>
            </button>
          ) : (
            <button
              key={item.key}
              type="button"
              title={item.label}
              onClick={() => setLightboxIndex(item.lightboxIdx)}
              className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] transition active:scale-[0.98]"
            >
              <img
                src={item.dataUrl}
                alt={item.label}
                loading="lazy"
                decoding="async"
                className="block max-h-[200px] max-w-[min(280px,100%)] w-auto object-contain"
              />
            </button>
          ),
        )}
      </div>

      {activeLightboxItem ? (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
          onClick={() => setLightboxIndex(null)}
        >
          <div
            className="absolute inset-x-4 top-4 flex items-center justify-between gap-3 text-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="min-w-0 truncate font-mono text-[12px]">
              {activeLightboxItem.label}
              {lightboxItems.length > 1 && lightboxIndex !== null
                ? ` (${lightboxIndex + 1}/${lightboxItems.length})`
                : ""}
            </span>
            <button
              type="button"
              aria-label="关闭预览"
              onClick={() => setLightboxIndex(null)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 bg-slate-900/80 text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div
            className="relative flex max-h-[82vh] max-w-[94vw] items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxItems.length > 1 && lightboxIndex !== null ? (
              <button
                type="button"
                aria-label="上一张"
                onClick={() =>
                  setLightboxIndex(
                    (lightboxIndex - 1 + lightboxItems.length) % lightboxItems.length,
                  )
                }
                className="absolute left-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-slate-900/75 text-white"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            ) : null}

            <img
              src={activeLightboxItem.dataUrl}
              alt={activeLightboxItem.label}
              className="block max-h-[80vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
            />

            {lightboxItems.length > 1 && lightboxIndex !== null ? (
              <button
                type="button"
                aria-label="下一张"
                onClick={() => setLightboxIndex((lightboxIndex + 1) % lightboxItems.length)}
                className="absolute right-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-slate-900/75 text-white"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
