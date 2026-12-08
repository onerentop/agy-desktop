import type { ToolViewedImage } from "@agy-desktop/shared";
import { ChevronLeft, ChevronRight, ImageOff, RefreshCw, X } from "lucide-react";
import { type TouchEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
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

export function setCachedMobileToolImage(
  key: string,
  value: { dataUrl: string; fileName: string },
) {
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
  initialLightboxIndex = null,
}: {
  images: ReadonlyArray<ToolViewedImage>;
  sessionId: string | null;
  align?: "start" | "end";
  showFailedFallback?: boolean;
  initialLightboxIndex?: number | null;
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
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(initialLightboxIndex);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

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

  // biome-ignore lint/correctness/useExhaustiveDependencies: retryTick is an intentional trigger to re-run image loading after a manual retry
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

  const closeLightbox = useCallback(() => {
    touchStartRef.current = null;
    setDragOffsetY(0);
    setLightboxIndex(null);
  }, []);

  useEffect(() => {
    if (lightboxIndex === null || lightboxItems.length === 0) {
      setDragOffsetY(0);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeLightbox();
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
  }, [lightboxIndex, lightboxItems.length, closeLightbox]);

  const handleTouchStart = useCallback((e: TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (e.touches.length === 1 && touch) {
      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    } else {
      touchStartRef.current = null;
    }
  }, []);

  const handleTouchMove = useCallback((e: TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touchStartRef.current || e.touches.length !== 1 || !touch) return;
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;
    if (dy > 0 && dy > Math.abs(dx)) {
      setDragOffsetY(Math.min(180, dy));
    }
  }, []);

  const handleTouchEnd = useCallback(
    (e: TouchEvent<HTMLDivElement>) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      const touch = e.changedTouches[0];
      if (!start || !touch) {
        setDragOffsetY(0);
        return;
      }
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      setDragOffsetY(0);
      if (dy > 65 && dy > Math.abs(dx) * 1.15) {
        closeLightbox();
      } else if (
        lightboxItems.length > 1 &&
        Math.abs(dx) > 55 &&
        Math.abs(dx) > Math.abs(dy) * 1.2
      ) {
        setLightboxIndex((prev) => {
          if (prev === null) return null;
          return dx < 0
            ? (prev + 1) % lightboxItems.length
            : (prev - 1 + lightboxItems.length) % lightboxItems.length;
        });
      }
    },
    [closeLightbox, lightboxItems.length],
  );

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

      {activeLightboxItem
        ? (() => {
            const lightboxNode = (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="图片预览"
                tabIndex={-1}
                className="fixed inset-0 z-[120] flex flex-col justify-between bg-black/92 backdrop-blur-md select-none"
                onClick={(e) => {
                  if ((e.target as HTMLElement | null)?.closest("button")) return;
                  closeLightbox();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    closeLightbox();
                  }
                }}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
              >
                {/* Top Header (Safe-Area Aware) */}
                <div
                  className="flex shrink-0 items-center justify-between gap-3 px-4 pb-2 text-slate-100"
                  style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 12px)" }}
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
                    onClick={closeLightbox}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-white/25 bg-white/15 px-3.5 text-[13px] font-semibold text-white transition active:scale-95"
                  >
                    <X className="h-4 w-4" />
                    <span>关闭</span>
                  </button>
                </div>

                {/* Center Stage (Tap anywhere on backdrop or image to dismiss) */}
                <div className="relative flex min-h-0 flex-1 items-center justify-center px-3">
                  {lightboxItems.length > 1 && lightboxIndex !== null ? (
                    <button
                      type="button"
                      aria-label="上一张"
                      onClick={(e) => {
                        e.stopPropagation();
                        setLightboxIndex(
                          (lightboxIndex - 1 + lightboxItems.length) % lightboxItems.length,
                        );
                      }}
                      className="absolute left-3 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white active:scale-95"
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                  ) : null}

                  <img
                    src={activeLightboxItem.dataUrl}
                    alt={activeLightboxItem.label}
                    style={{
                      maxHeight:
                        "calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 152px)",
                      transform:
                        dragOffsetY > 0
                          ? `translateY(${dragOffsetY}px) scale(${Math.max(0.9, 1 - dragOffsetY / 900)})`
                          : undefined,
                    }}
                    className="block max-w-[90vw] cursor-zoom-out rounded-xl object-contain shadow-2xl transition-transform duration-75"
                  />

                  {lightboxItems.length > 1 && lightboxIndex !== null ? (
                    <button
                      type="button"
                      aria-label="下一张"
                      onClick={(e) => {
                        e.stopPropagation();
                        setLightboxIndex((lightboxIndex + 1) % lightboxItems.length);
                      }}
                      className="absolute right-3 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white active:scale-95"
                    >
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  ) : null}
                </div>

                {/* Bottom Thumb-Zone Dock */}
                <div
                  className="flex shrink-0 items-center justify-center gap-3 px-4 pt-2"
                  style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 18px)" }}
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
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white active:scale-95"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                  ) : null}

                  <button
                    type="button"
                    data-testid="lightbox-bottom-close"
                    onClick={closeLightbox}
                    className="inline-flex h-11 items-center gap-1.5 rounded-full bg-white px-6 text-[13.5px] font-semibold text-zinc-950 shadow-lg transition active:scale-95"
                  >
                    <X className="h-4 w-4" />
                    <span>关闭预览</span>
                  </button>

                  {lightboxItems.length > 1 && lightboxIndex !== null ? (
                    <button
                      type="button"
                      aria-label="下一张"
                      onClick={() => setLightboxIndex((lightboxIndex + 1) % lightboxItems.length)}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white active:scale-95"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
              </div>
            );
            return typeof document !== "undefined"
              ? createPortal(lightboxNode, document.body)
              : lightboxNode;
          })()
        : null}
    </>
  );
}
