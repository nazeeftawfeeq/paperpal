/**
 * Shared 4-tier responsive viewport hook used by both Viewer and Library:
 * - phone (< 768px): bottom sheets, compact bars;
 * - tablet-narrow (768–899px): overlay slide-over drawers;
 * - tablet-wide (900–1199px): single docked panel / overlay Inspector;
 * - desktop (>= 1200px): side-by-side docked panels.
 *
 * `useViewport()` subscribes ONLY to breakpoint `matchMedia` transitions so
 * consumers never re-render on per-pixel resize events within the same tier.
 * Callers that genuinely need pixel width (e.g. Viewer `RightPanel` width math)
 * opt into `useViewportWidth()` explicitly.
 */
import { useEffect, useMemo, useState } from "react";

export const PHONE_MAX = 767.98;
export const TABLET_NARROW_MAX = 899.98;
export const TABLET_WIDE_MAX = 1199.98;

export const PHONE_QUERY = `(max-width: ${PHONE_MAX}px)`;
export const OVERLAY_QUERY = `(max-width: ${TABLET_NARROW_MAX}px)`;
export const TABLET_WIDE_QUERY = `(max-width: ${TABLET_WIDE_MAX}px)`;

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
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(OVERLAY_QUERY).matches
    : false;
}

export interface ViewportInfo {
  tier: ViewportTier;
  isPhone: boolean;
  isOverlay: boolean;
  canDockBoth: boolean;
}

export function readViewportTier(): ViewportTier {
  if (typeof window === "undefined") return "desktop";
  if (typeof window.matchMedia === "function") {
    if (window.matchMedia(PHONE_QUERY).matches) return "phone";
    if (window.matchMedia(OVERLAY_QUERY).matches) return "tablet-narrow";
    if (window.matchMedia(TABLET_WIDE_QUERY).matches) return "tablet-wide";
    return "desktop";
  }
  return viewportTierForWidth(window.innerWidth);
}

/**
 * Reactive viewport tier for responsive docking/drawer/sheet layouts.
 * Only triggers a re-render when crossing one of the 3 tier breakpoints.
 */
export function useViewport(): ViewportInfo {
  const [tier, setTier] = useState<ViewportTier>(readViewportTier);

  useEffect(() => {
    const update = () => {
      const next = readViewportTier();
      setTier((prev) => (prev === next ? prev : next));
    };

    if (typeof window.matchMedia === "function") {
      const queries = [PHONE_QUERY, OVERLAY_QUERY, TABLET_WIDE_QUERY].map((q) =>
        window.matchMedia(q),
      );
      for (const mq of queries) mq.addEventListener("change", update);
      return () => {
        for (const mq of queries) mq.removeEventListener("change", update);
      };
    }

    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  return useMemo<ViewportInfo>(
    () => ({
      tier,
      isPhone: tier === "phone",
      isOverlay: isOverlayTier(tier),
      canDockBoth: canDockBothPanels(tier),
    }),
    [tier],
  );
}

/** Alias kept for clarity when explicitly choosing tier-only subscription. */
export const useViewportTier = useViewport;

/** Reactive live pixel width — opt-in only for layouts doing pixel math (e.g. RightPanel). */
export function useViewportWidth(): number {
  const [width, setWidth] = useState<number>(currentViewportWidth);
  useEffect(() => {
    const update = () => {
      const next = currentViewportWidth();
      setWidth((prev) => (prev === next ? prev : next));
    };
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return width;
}

/** Reactive boolean for a single CSS media query without per-pixel resize churn. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [query]);
  return matches;
}

export function useIsPhone(): boolean {
  return useViewport().isPhone;
}
