/**
 * The annotation colours offered for highlights, text markup, areas and notes. Each has a
 * meaning the user can rename (ColorMeanings.tsx; defaults in the backend's
 * `ANNOTATION_COLOR_MEANINGS`).
 */
export const ANNOTATION_COLORS = [
  { name: "Yellow", value: "#FFD54F" },
  { name: "Red", value: "#FF6B6B" },
  { name: "Green", value: "#51CF66" },
  { name: "Blue", value: "#4DABF7" },
  { name: "Purple", value: "#B197FC" },
] as const;

export const INK_COLORS = [
  { name: "Red", value: "#E03131" },
  { name: "Blue", value: "#1C7ED6" },
  { name: "Green", value: "#2F9E44" },
  { name: "Black", value: "#212529" },
  { name: "Orange", value: "#F08C00" },
] as const;

/** Pen widths, in points. */
export const INK_WIDTHS = [1, 2, 4, 8] as const;

/** Highlighter pen widths, in points (a line of body text is about 12). */
export const HIGHLIGHTER_WIDTHS = [8, 12, 18, 24] as const;

/** Text box sizes, in points. */
export const FONT_SIZES = [10, 12, 16, 24] as const;

/**
 * Eraser sizes in screen CSS pixels. All 4 SVG cursors stay strictly within the 32×32 px
 * cross-platform OS cursor cap (diameter + 4 px stroke halo <= 32 px), giving a 12.25× area
 * range with zero DOM cursor lag.
 */
export const ERASER_SIZES = [
  { id: "sm", label: "Small", radiusPx: 4, previewPx: 6 },
  { id: "md", label: "Medium", radiusPx: 7, previewPx: 10 },
  { id: "lg", label: "Large", radiusPx: 11, previewPx: 14 },
  { id: "xl", label: "Extra large", radiusPx: 14, previewPx: 18 },
] as const;

export type EraserSize = (typeof ERASER_SIZES)[number]["id"];
export const ERASER_SIZE_IDS = ["sm", "md", "lg", "xl"] as const;
export const DEFAULT_ERASER_SIZE: EraserSize = "md";

export function eraserRadiusPx(size: EraserSize): number {
  return ERASER_SIZES.find((s) => s.id === size)?.radiusPx ?? 7;
}

/** The tools whose options show in the row above the pill (navigation/ToolOptions). */
export const TOOLS_WITH_OPTIONS: ReadonlySet<string> = new Set(["highlight", "ink-highlight", "ink", "note", "square", "free-text", "eraser"]);
