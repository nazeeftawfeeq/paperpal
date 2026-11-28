/**
 * Responsive viewport tiers and panel-width math for the viewer (specs/viewer.md Phase 7b):
 * - phone (< 768px): 80dvh bottom sheets, auto-hiding floating top bar, docked bottom bar;
 * - tablet-narrow (768–899px): static top bar, overlay slide-over drawers (mutually exclusive);
 * - tablet-wide (900–1199px): static top bar, mutually exclusive docked panels (canvas >= 420px);
 * - desktop (>= 1200px): static top bar, side-by-side docked panels (canvas >= 360px).
 */
import { useEffect, useState } from "react";

export const PHONE_MAX = 767.98;
export const TABLET_NARROW_MAX = 899.98;
export const TABLET_WIDE_MAX = 1199.98;

export const PHONE_QUERY = `(max-width: ${PHONE_MAX}px)`;
export const OVERLAY_QUERY = `(max-width: ${TABLET_NARROW_MAX}px)`;

export const PANEL_MIN = 320;
export const PANEL_MAX = 720;
export const RAIL_PANEL_WIDTH = 264;
export const MIN_CANVAS_DESKTOP = 360;
export const MIN_CANVAS_TABLET_WIDE = 420;
const DRAWER_MAX_WIDTH = 420;
const DRAWER_EDGE_GUTTER = 64;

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

/**
 * Resolve which panels start open on initial load from persisted desktop preferences:
 * - overlay tiers (`phone`, `tablet-narrow`) always start closed;
 * - `tablet-wide` opens at most one docked panel (preferring the right workspace panel);
 * - `desktop` restores both independently.
 */
export function initialOpenPanels(opts: {
  tier: ViewportTier;
  storedRailOpen: boolean;
  storedPanelOpen: boolean;
}): { railOpen: boolean; panelOpen: boolean } {
  if (isOverlayTier(opts.tier)) return { railOpen: false, panelOpen: false };
  if (!canDockBothPanels(opts.tier)) {
    if (opts.storedPanelOpen) return { railOpen: false, panelOpen: true };
    return { railOpen: opts.storedRailOpen, panelOpen: false };
  }
  return { railOpen: opts.storedRailOpen, panelOpen: opts.storedPanelOpen };
}

/**
 * Maximum width the right panel may occupy without squeezing the PDF canvas below its floor.
 * On `tablet-narrow` it renders as a slide-over drawer capped so the reader sees page context.
 */
export function maxRightPanelWidth(opts: {
  viewportWidth: number;
  tier: ViewportTier;
  leftDockedOpen: boolean;
  leftWidth?: number;
}): number {
  const leftWidth = opts.leftWidth ?? RAIL_PANEL_WIDTH;
  if (opts.tier === "phone") return opts.viewportWidth;
  if (opts.tier === "tablet-narrow") {
    return Math.min(DRAWER_MAX_WIDTH, Math.max(PANEL_MIN, opts.viewportWidth - DRAWER_EDGE_GUTTER));
  }
  if (opts.tier === "tablet-wide") {
    return Math.min(PANEL_MAX, Math.max(PANEL_MIN, opts.viewportWidth - MIN_CANVAS_TABLET_WIDE));
  }
  const available = opts.viewportWidth - (opts.leftDockedOpen ? leftWidth : 0) - MIN_CANVAS_DESKTOP;
  return Math.min(PANEL_MAX, Math.max(PANEL_MIN, available));
}

export function effectiveRightPanelWidth(opts: {
  viewportWidth: number;
  tier: ViewportTier;
  preferredWidth: number;
  leftDockedOpen: boolean;
  leftWidth?: number;
}): number {
  const maxAllowed = maxRightPanelWidth(opts);
  const clampedPreferred = Math.min(PANEL_MAX, Math.max(PANEL_MIN, opts.preferredWidth));
  return Math.round(Math.min(clampedPreferred, maxAllowed));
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

/** Reactive viewport width & tier for responsive viewer docking/drawer/sheet layout. */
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
