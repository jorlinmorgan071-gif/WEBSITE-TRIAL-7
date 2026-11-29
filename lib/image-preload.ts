/**
 * STEP 4A-2 — client-side preloading that matches next/image EXACTLY.
 *
 * Why this exists: a naive `new Image(); img.src = "/images/…"` preload is
 * useless — next/image requests the OPTIMIZED url
 * (`/_next/image?url=…&w=…&q=…`), so the browser downloads the file twice.
 * These helpers compute the exact url the mounted <Image> will request (same
 * width the browser picks from its srcset, same quality) so a preload warms
 * the very cache entry the slide/card then renders from.
 *
 * Keep DEVICE_SIZES / IMAGE_QUALITY in sync with `images` in next.config.mjs.
 */

"use client";

import { useEffect, useState } from "react";

/** Mirror of next.config.mjs `images.deviceSizes` — keep in sync. */
export const DEVICE_SIZES = [640, 750, 828, 1080, 1200, 1920] as const;

/** The built-in optimizer default quality next/image uses (q=75). */
export const IMAGE_QUALITY = 75;

/** The width the browser will pick from the srcset for a CSS-pixel size. */
export function pickOptimizedWidth(cssWidth: number): number {
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const target = Math.max(1, Math.ceil(cssWidth * dpr));
  return (
    DEVICE_SIZES.find((w) => w >= target) ??
    DEVICE_SIZES[DEVICE_SIZES.length - 1]
  );
}

/** The exact /_next/image url a <Image> with `sizes`-derived CSS width uses. */
export function optimizedImageUrl(src: string, cssWidth: number): string {
  return `/_next/image?url=${encodeURIComponent(src)}&w=${pickOptimizedWidth(
    cssWidth
  )}&q=${IMAGE_QUALITY}`;
}

/**
 * Preload + decode an optimized image. Resolves once decoded (or failed —
 * a broken photo must never stall a slideshow; the caller's onError fallback
 * handles display). Never rejects.
 */
export function preloadAndDecode(src: string, cssWidth: number): Promise<void> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.decoding = "async";
    img.src = optimizedImageUrl(src, cssWidth);
    const done = () => resolve();
    if (typeof img.decode === "function") {
      img.decode().then(done, done);
    } else {
      img.onload = done;
      img.onerror = done;
    }
  });
}

/** Viewport breakpoint check. Null until measured on the client (one
 *  frame) — gate preloads/mounts on a non-null value so the FIRST request
 *  already carries the right variant (no desktop-then-800 double fetch). */
export function useIsMobileViewport(): boolean | null {
  const [isMobile, setIsMobile] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return isMobile;
}
