/**
 * Mobile render DPR cap for the main EmbedPDF `<Stage>` (specs/mobile-render-dpr.md).
 *
 * High-density phones (3.0x-3.5x DPR) multiply PDFium tile pixel counts by 9x-12x when zoomed,
 * stalling zoomed-in panning. Capping the stage render DPR at 2.0 on coarse-pointer (touch)
 * devices cuts raster pixel/tile area by 55%-67% while leaving CSS layout (`contentWidth`,
 * `contentHeight`), `viewScale`, and all annotation/selection coordinates identical, and leaving
 * desktop (fine-pointer) devices untouched.
 */
export const MAX_TOUCH_STAGE_DPR = 2;

/**
 * Compute the effective device pixel ratio to pass to EmbedPDF's `stage.setDevicePixelRatio(...)`.
 *
 * - Non-finite or non-positive `rawDpr` values normalize to `1`.
 * - Coarse-pointer (touch) devices are capped at `MAX_TOUCH_STAGE_DPR` (`2`).
 * - Fine-pointer (desktop/laptop) devices pass `rawDpr` through unchanged.
 */
export function effectiveStageDpr(rawDpr: number, isCoarsePointer: boolean): number {
  const safe = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;
  return isCoarsePointer ? Math.min(safe, MAX_TOUCH_STAGE_DPR) : safe;
}
