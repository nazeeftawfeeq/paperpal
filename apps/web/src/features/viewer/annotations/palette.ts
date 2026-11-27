/** The annotation colours offered everywhere (Phase 3 gives them renamable meanings). */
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

/** The tools whose colours and widths show in the options row (navigation/ToolOptions). */
export const TOOLS_WITH_OPTIONS: ReadonlySet<string> = new Set(["highlight", "ink-highlight", "ink"]);
