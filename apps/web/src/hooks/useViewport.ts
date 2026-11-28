/**
 * Shared 4-tier responsive viewport hook used by both Viewer and Library (specs/ui-revamp.md):
 * - phone (< 768px): bottom sheets, compact bars;
 * - tablet-narrow (768–899px): overlay slide-over drawers (mutually exclusive);
 * - tablet-wide (900–1199px): mutually exclusive docked panels;
 * - desktop (>= 1200px): side-by-side docked panels.
 */
import { useEffect, useState } from "react";

export const PHONE_MAX = 767.98;
export const TABLET_NARROW_MAX = 899.98;
export const TABLET_WIDE_MAX = 1199.98;

export const PHONE_QUERY = `(max-width: ${PHONE_MAX}px)`;
export const OVERLAY_QUERY = `(max-width: ${TABLET_NARROW_MAX}px)`;

export type ViewportTier = "phone" | "tablet-narrow" | "tablet-wide" | "desktop";

export function viewportTierForWidth(width: number): ViewportTier {
  if (width < 768) return "phone";
  if (width < 900) return "tablet-narrow";
  if (width < 1200) return "tablet-wide";
  return "desktop";
}

export function isOverlayTier(tier: ViewportTier): boolean {
  return tier === "phone" || tier === "tablet-narrow";
}

export function canDockBothPanels(tier: ViewportTier): boolean {
  return tier === "desktop";
}

export function currentViewportWidth(): number {
  return typeof window !== "undefined" ? window.innerWidth : 1280;
}

export function isOverlayViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(OVERLAY_QUERY).matches;
}

export interface ViewportInfo {
  width: number;
  tier: ViewportTier;
  isPhone: boolean;
  isOverlay: boolean;
  canDockBoth: boolean;
}

function readViewport(): ViewportInfo {
  const width = currentViewportWidth();
  const tier = viewportTierForWidth(width);
  return {
    width,
    tier,
    isPhone: tier === "phone",
    isOverlay: isOverlayTier(tier),
    canDockBoth: canDockBothPanels(tier),
  };
}

/** Reactive viewport width & tier for responsive docking/drawer/sheet layouts. */
export function useViewport(): ViewportInfo {
  const [info, setInfo] = useState<ViewportInfo>(readViewport);
  useEffect(() => {
    const update = () => {
      const next = readViewport();
      setInfo((prev) => (prev.width === next.width && prev.tier === next.tier ? prev : next));
    };
    window.addEventListener("resize", update);
    const queries = [PHONE_QUERY, OVERLAY_QUERY, `(max-width: ${TABLET_WIDE_MAX}px)`].map((q) => window.matchMedia(q));
    for (const mq of queries) mq.addEventListener("change", update);
    return () => {
      window.removeEventListener("resize", update);
      for (const mq of queries) mq.removeEventListener("change", update);
    };
  }, []);
  return info;
}

export function useIsPhone(): boolean {
  return useViewport().isPhone;
}
