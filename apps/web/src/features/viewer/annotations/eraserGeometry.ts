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
  | { subtype: "highlight" | "underline" | "strikeout" | "squiggly"; quadPoints: readonly Quad[] };

/** The eraser's id in the interaction plugin (`interaction.activateTool(ERASER_TOOL)`). */
export const ERASER_TOOL = "eraser";

/** The subtypes the eraser removes: drawings and text markup, never notes, areas or text boxes. */
export const ERASABLE_SUBTYPES: ReadonlySet<string> = new Set(["ink", "highlight", "underline", "strikeout", "squiggly"]);

/** Text markup the eraser removes whole: highlights, underlines, strike-throughs, squiggles. */
export const QUAD_SUBTYPES: ReadonlySet<string> = new Set(["highlight", "underline", "strikeout", "squiggly"]);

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
  if (QUAD_SUBTYPES.has(annotation.subtype)) return hitsQuads((annotation as { quadPoints: readonly Quad[] }).quadPoints, a, b, radius);
  return false;
}


const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/**
 * The part of segment pq (as t from 0 to 1) within `reach` of the eraser's path ab, or null.
 * The distance from a point moving along pq to ab is convex in t, so that part is one
 * interval: find the nearest point, then each end, by bisection.
 */
export function cutInterval(p: Pt, q: Pt, a: Pt, b: Pt, reach: number): [number, number] | null {
  const d = (t: number) => pointToSegment(lerp(p, q, t), a, b);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (d(m1) <= d(m2)) hi = m2;
    else lo = m1;
  }
  const mid = (lo + hi) / 2;
  if (d(mid) > reach) return null;
  const edge = (inside: number, outside: number) => {
    if (d(outside) <= reach) return outside;
    for (let i = 0; i < 30; i++) {
      const m = (inside + outside) / 2;
      if (d(m) <= reach) inside = m;
      else outside = m;
    }
    return inside;
  };
  return [edge(mid, 0), edge(mid, 1)];
}

const lengthOf = (stroke: readonly Pt[]) => stroke.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - stroke[i].x, p.y - stroke[i].y), 0);

/** Pieces shorter than this (in points) are dropped, so a cut leaves no specks. */
const MIN_PIECE = 0.75;

/**
 * Cut what the eraser's path ab passes over out of a drawing's strokes ("erase part of a
 * stroke"): a stroke it crosses becomes the pieces either side. `radius` is the eraser's reach;
 * the stroke's own half width is added, so whatever is drawn under the eraser goes. Returns
 * null when the path touches nothing, else the strokes that are left (empty: nothing is).
 */
export function cutInk(inkList: readonly (readonly Pt[])[], strokeWidth: number, a: Pt, b: Pt, radius: number): Pt[][] | null {
  const reach = radius + Math.max(strokeWidth, 0) / 2;
  let touched = false;
  const out: Pt[][] = [];
  for (const stroke of inkList) {
    if (!stroke.length) continue;
    if (stroke.length === 1) {
      if (pointToSegment(stroke[0], a, b) <= reach) touched = true;
      else out.push([stroke[0]]);
      continue;
    }
    const pieces: Pt[][] = [];
    let cut = false;
    let cur: Pt[] = pointToSegment(stroke[0], a, b) <= reach ? [] : [stroke[0]];
    for (let i = 1; i < stroke.length; i++) {
      const p = stroke[i - 1];
      const q = stroke[i];
      const part = cutInterval(p, q, a, b, reach);
      if (!part) {
        if (!cur.length) cur.push(p);
        cur.push(q);
        continue;
      }
      cut = true;
      const [t0, t1] = part;
      if (t0 > 0 && cur.length) cur.push(lerp(p, q, t0));
      if (cur.length) pieces.push(cur);
      cur = t1 < 1 ? [lerp(p, q, t1), q] : [];
    }
    if (cur.length) pieces.push(cur);
    if (!cut) {
      out.push([...stroke]);
      continue;
    }
    touched = true;
    for (const piece of pieces) if (piece.length > 1 && lengthOf(piece) >= MIN_PIECE) out.push(piece);
  }
  return touched ? out : null;
}
