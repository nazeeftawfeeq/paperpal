/**
 * Viewer-specific panel-width math built on the shared 4-tier responsive viewport hook
 * (`src/hooks/useViewport.ts`). Re-exports the viewport primitives so viewer modules can
 * keep importing from `./layout`.
 */
import { canDockBothPanels, isOverlayTier, type ViewportTier } from "../../../hooks/useViewport";

export {
  canDockBothPanels,
  currentViewportWidth,
  isOverlayTier,
  isOverlayViewport,
  OVERLAY_QUERY,
  PHONE_MAX,
  PHONE_QUERY,
  TABLET_NARROW_MAX,
  TABLET_WIDE_MAX,
  TABLET_WIDE_QUERY,
  useIsPhone,
  useMediaQuery,
  useViewport,
  useViewportTier,
  useViewportWidth,
  viewportTierForWidth,
  type ViewportInfo,
  type ViewportTier,
} from "../../../hooks/useViewport";

export const PANEL_MIN = 320;
export const PANEL_MAX = 720;
export const RAIL_PANEL_WIDTH = 264;
export const MIN_CANVAS_DESKTOP = 360;
export const MIN_CANVAS_TABLET_WIDE = 420;
const DRAWER_MAX_WIDTH = 420;
const DRAWER_EDGE_GUTTER = 64;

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
