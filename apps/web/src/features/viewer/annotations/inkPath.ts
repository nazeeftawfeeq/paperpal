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
