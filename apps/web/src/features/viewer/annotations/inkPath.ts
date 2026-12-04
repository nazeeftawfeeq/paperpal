/**
 * Shared geometry and SVG path builder for freehand ink annotations (`ink` and `ink_highlight`).
 *
 * Used identically during live pointer/touch drawing (`InkTool` / `InkLayer`) and for committed
 * ink annotations, so a stroke never shifts or morphs when the pen lifts (unlike EmbedPDF's
 * built-in Acrobat/PDFium Schneider cubic fitter, which allows up to √2 pt of drift).
 *
 * Subtle smoothing uses local quadratic midpoint Béziers (`Q p[i] mid(p[i], p[i+1])`):
 * - starts at the exact first point and ends at the exact last point;
 * - stays inside the convex hull of each triplet (sub-pixel deviation, zero overshoot, crisp corners);
 * - commutes with affine page transforms (`toPixels`), so live and committed renders are bit-identical.
 */

export interface InkPoint {
  readonly x: number;
  readonly y: number;
}

export interface PageBounds {
  readonly width: number;
  readonly height: number;
}

export interface ClippedSegment {
  readonly start: InkPoint;
  readonly end: InkPoint;
  readonly clippedStart: boolean;
  readonly clippedEnd: boolean;
}

/** True when a page-space point lies on or inside `[0, width] × [0, height]`. */
export function isInsidePage(point: InkPoint, bounds: PageBounds): boolean {
  return point.x >= 0 && point.x <= bounds.width && point.y >= 0 && point.y <= bounds.height;
}

/** Clamp a page-space point to `[0, width] × [0, height]`. */
export function clampPointToPage(point: InkPoint, bounds: PageBounds): InkPoint {
  const x = Math.min(bounds.width, Math.max(0, point.x));
  const y = Math.min(bounds.height, Math.max(0, point.y));
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y };
}

/**
 * Exact Liang–Barsky clipping of segment `from → to` against the page rectangle
 * `[0, width] × [0, height]`. Returns `null` when the segment never enters the page.
 */
export function clipSegmentToPage(from: InkPoint, to: InkPoint, bounds: PageBounds): ClippedSegment | null {
  const { width, height } = bounds;
  if (width < 0 || height < 0) return null;

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  if (
    !clip(-dx, from.x) ||
    !clip(dx, width - from.x) ||
    !clip(-dy, from.y) ||
    !clip(dy, height - from.y)
  ) {
    return null;
  }

  const start = t0 === 0 ? clampPointToPage(from, bounds) : clampPointToPage({ x: from.x + t0 * dx, y: from.y + t0 * dy }, bounds);
  const end = t1 === 1 ? clampPointToPage(to, bounds) : clampPointToPage({ x: from.x + t1 * dx, y: from.y + t1 * dy }, bounds);
  return { start, end, clippedStart: t0 > 0, clippedEnd: t1 < 1 };
}

/** Minimum distance between consecutive pointer samples, in PDF page points (~0.8 CSS px at 100%). */
export const MIN_SAMPLE_DISTANCE_PT = 0.6;

/** Minimum distance for appending the final pointerup endpoint so strokes end cleanly at lift. */
const MIN_END_DISTANCE_PT = 0.05;

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

function dist(a: InkPoint, b: InkPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Append a pointer sample to a stroke if it moved at least `minDistance` from the previous sample.
 * Returns the original array reference unchanged when the point is skipped, avoiding needless renders.
 */
export function appendInkSample(
  points: readonly InkPoint[],
  next: InkPoint,
  minDistance: number = MIN_SAMPLE_DISTANCE_PT,
): readonly InkPoint[] {
  if (points.length === 0) return [next];
  const prev = points[points.length - 1];
  if (dist(prev, next) < minDistance) return points;
  return [...points, next];
}

/**
 * Finalise a stroke on pointerup, ensuring the lift point is captured even if it was closer than
 * `MIN_SAMPLE_DISTANCE_PT` to the last move sample.
 */
export function finishInkStroke(points: readonly InkPoint[], end: InkPoint): InkPoint[] {
  if (points.length === 0) return [end];
  const prev = points[points.length - 1];
  if (dist(prev, end) < MIN_END_DISTANCE_PT) return [...points];
  return [...points, end];
}

/**
 * Convert a stroke's points into an SVG `<path d="...">` string using local quadratic midpoint
 * smoothing. A single-point stroke becomes a tiny segment that paints a round dot under
 * `stroke-linecap="round"`.
 */
export function inkStrokeToSvgPath(points: readonly InkPoint[]): string {
  const n = points.length;
  if (n === 0) return "";
  const p0 = points[0];
  if (n === 1) return `M${fmt(p0.x)} ${fmt(p0.y)} l0.01 0`;
  if (n === 2) {
    const p1 = points[1];
    return `M${fmt(p0.x)} ${fmt(p0.y)} L${fmt(p1.x)} ${fmt(p1.y)}`;
  }

  const parts: string[] = [`M${fmt(p0.x)} ${fmt(p0.y)}`];
  const firstMidX = (p0.x + points[1].x) / 2;
  const firstMidY = (p0.y + points[1].y) / 2;
  parts.push(`L${fmt(firstMidX)} ${fmt(firstMidY)}`);

  for (let i = 1; i < n - 1; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    parts.push(`Q${fmt(curr.x)} ${fmt(curr.y)} ${fmt(midX)} ${fmt(midY)}`);
  }

  const last = points[n - 1];
  parts.push(`L${fmt(last.x)} ${fmt(last.y)}`);
  return parts.join(" ");
}

/** Combine multiple strokes of one ink annotation into a single SVG path string. */
export function inkStrokesToSvgPath(strokes: readonly (readonly InkPoint[])[]): string {
  const parts: string[] = [];
  for (const stroke of strokes) {
    const d = inkStrokeToSvgPath(stroke);
    if (d) parts.push(d);
  }
  return parts.join(" ");
}
