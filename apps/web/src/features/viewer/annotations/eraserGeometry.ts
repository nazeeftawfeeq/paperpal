/**
 * Hit-testing for the eraser (Eraser.tsx): which annotations a stretch of the pointer's path
 * touches. Pure geometry in page space (PDF points, y down), unit-tested in eraserGeometry.test.ts.
 *
 * The eraser tests the path between two pointer samples, not just the samples, so a fast
 * swipe still catches a thin stroke it crossed between two moves.
 */

export interface Pt {
  x: number;
  y: number;
}

export interface Quad {
  upperLeft: Pt;
  upperRight: Pt;
  lowerLeft: Pt;
  lowerRight: Pt;
}

/** The annotation fields the eraser reads. */
export type Erasable =
  | { subtype: "ink"; inkList: readonly (readonly Pt[])[]; strokeWidth?: number }
  | { subtype: "highlight"; quadPoints: readonly Quad[] };

/** The eraser's id in the interaction plugin (`interaction.activateTool(ERASER_TOOL)`). */
export const ERASER_TOOL = "eraser";

/** The subtypes the eraser removes: drawings and highlights, never notes. */
export const ERASABLE_SUBTYPES: ReadonlySet<string> = new Set(["ink", "highlight"]);

const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;

/** Distance from point p to segment ab. */
export function pointToSegment(p: Pt, a: Pt, b: Pt): number {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / len2));
  return Math.hypot(p.x - (a.x + t * ab.x), p.y - (a.y + t * ab.y));
}

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = cross(sub(b, a), sub(c, a));
  const d2 = cross(sub(b, a), sub(d, a));
  const d3 = cross(sub(d, c), sub(a, c));
  const d4 = cross(sub(d, c), sub(b, c));
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Shortest distance between segments ab and cd (0 when they cross). */
export function segmentToSegment(a: Pt, b: Pt, c: Pt, d: Pt): number {
  if (segmentsCross(a, b, c, d)) return 0;
  return Math.min(pointToSegment(a, c, d), pointToSegment(b, c, d), pointToSegment(c, a, b), pointToSegment(d, a, b));
}

/** Whether p is inside a convex polygon (either winding). */
function insideConvex(p: Pt, poly: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const s = Math.sign(cross(sub(poly[(i + 1) % poly.length], poly[i]), sub(p, poly[i])));
    if (s === 0) continue;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Whether the eraser's path ab, `radius` wide on each side, touches an ink drawing. */
export function hitsInk(inkList: readonly (readonly Pt[])[], strokeWidth: number, a: Pt, b: Pt, radius: number): boolean {
  const reach = radius + Math.max(strokeWidth, 0) / 2;
  for (const stroke of inkList) {
    if (stroke.length === 1 && segmentToSegment(a, b, stroke[0], stroke[0]) <= reach) return true;
    for (let i = 1; i < stroke.length; i++) {
      if (segmentToSegment(a, b, stroke[i - 1], stroke[i]) <= reach) return true;
    }
  }
  return false;
}

/** Whether the eraser's path ab, `radius` wide on each side, touches a highlight's quads. */
export function hitsQuads(quads: readonly Quad[], a: Pt, b: Pt, radius: number): boolean {
  for (const q of quads) {
    const poly = [q.upperLeft, q.upperRight, q.lowerRight, q.lowerLeft];
    if (insideConvex(a, poly) || insideConvex(b, poly)) return true;
    for (let i = 0; i < poly.length; i++) {
      if (segmentToSegment(a, b, poly[i], poly[(i + 1) % poly.length]) <= radius) return true;
    }
  }
  return false;
}

/** Whether the eraser's path from a to b touches the annotation. */
export function eraserHits(annotation: Erasable, a: Pt, b: Pt, radius: number): boolean {
  if (annotation.subtype === "ink") return hitsInk(annotation.inkList, annotation.strokeWidth ?? 1, a, b, radius);
  if (annotation.subtype === "highlight") return hitsQuads(annotation.quadPoints, a, b, radius);
  return false;
}
