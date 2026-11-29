"use client";

/**
 * STEP 3 — "Get Your Fried Omena" product section (STEP 4A: data now comes
 * from the server — database catalogue with lib/products.ts fallback).
 * One product renders the featured showcase; two or more switch to a
 * responsive product grid (1 column mobile, 2 tablet, 3 desktop).
 *
 * STEP 4A-2 — the section watches for NEAR (about one viewport before it
 * enters): from that moment every product photo is preloaded + decoded
 * (the exact optimized urls the cards will request), and the mounted
 * <Image> layers switch to eager loading. Photos are settled before the
 * visitor scrolls in — no dark cards popping in late. The entrance
 * animation still waits for the real entrance.
 */

import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  PRODUCTS_EYEBROW,
  PRODUCTS_HEADING,
  PRODUCTS_SUBHEADING,
  type Product,
} from "@/lib/products";
import { EASE_LUXE } from "@/lib/design-tokens";
import { preloadAndDecode, useIsMobileViewport } from "@/lib/image-preload";
import ProductShowcase from "@/components/ProductShowcase";
import ProductCard from "@/components/ProductCard";

/** The CSS width a product photo occupies — mirrors the cards' sizes attr. */
function productPhotoCssWidth(single: boolean): number {
  const vw = window.innerWidth;
  if (vw <= 768) return 0.92 * vw;
  if (single) return 560;
  if (vw <= 1024) return 0.45 * vw;
  return 0.3 * vw;
}

export default function ProductsSection({ products }: { products: Product[] }) {
  const sectionRef = useRef<HTMLElement>(null);
  /** True once the section has entered the viewport (entrance reveal). */
  const [entered, setEntered] = useState(false);
  /** True once the section is within about one viewport — preloading starts. */
  const [near, setNear] = useState(false);
  const isMobile = useIsMobileViewport();

  /* Reduced-motion must be applied AFTER mount: the server cannot know
   * the user's OS setting, so branching the render on it directly makes
   * the client markup differ from SSR (React #418 hydration error). */
  const prefersReduced = useReducedMotion();
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    setReducedMotion(!!prefersReduced);
  }, [prefersReduced]);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setEntered(true);
          io.disconnect();
        }
      },
      { threshold: 0.25 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  /* NEAR — one viewport before entering: preload + decode every product
   * photo (the exact /_next/image urls the cards request; see
   * lib/image-preload.ts). By the time the section scrolls in, the photos
   * are decoded and the cards paint instantly. */
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "100% 0px 100% 0px", threshold: 0 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    // wait for the viewport measurement so the first preload carries the
    // right variant (never fetch desktop AND 800px for one photo)
    if (!near || isMobile === null) return;
    const cssWidth = productPhotoCssWidth(products.length === 1);
    products.forEach((p) => {
      p.images.forEach((img) =>
        preloadAndDecode(isMobile ? img.srcMobile : img.src, cssWidth)
      );
    });
  }, [near, products, isMobile]);

  return (
    <section
      id="products"
      ref={sectionRef}
      aria-label={PRODUCTS_HEADING}
      className="relative isolate flex w-full flex-col items-center overflow-hidden bg-background px-4 py-24 sm:px-6"
    >
      {/* ---------- heading ---------- */}
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.25em] text-gold">
          {PRODUCTS_EYEBROW}
        </p>
        <h2 className="max-w-2xl font-serif text-3xl font-semibold text-cream sm:text-4xl md:text-5xl">
          {PRODUCTS_HEADING}
        </h2>
        <div className="gold-rule w-40" aria-hidden />
        <p className="max-w-xl font-sans text-sm leading-relaxed text-muted sm:text-base">
          {PRODUCTS_SUBHEADING}
        </p>
      </div>

      {/* ---------- showcase (1 product) or grid (2+) — one entrance ---------- */}
      <motion.div
        className="mt-10 w-full"
        initial={false}
        animate={entered ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 }}
        transition={{ duration: reducedMotion ? 0 : 0.7, ease: EASE_LUXE }}
        style={{ opacity: entered ? undefined : 0 }}
      >
        {products.length === 1 ? (
          <ProductShowcase
            product={products[0]}
            near={near}
            reducedMotion={reducedMotion}
          />
        ) : products.length > 1 ? (
          <div className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
            {products.map((p) => (
              <ProductCard key={p.id} product={p} near={near} />
            ))}
          </div>
        ) : (
          <p className="mx-auto mt-8 max-w-md font-sans text-sm leading-relaxed text-muted">
            Our menu is being updated right now. Please order on WhatsApp — we
            reply fast.
          </p>
        )}
      </motion.div>
    </section>
  );
}
