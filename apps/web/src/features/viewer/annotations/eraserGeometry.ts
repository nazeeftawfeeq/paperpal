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

export interface AABB {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Tight bounding box around an ink annotation's strokes, expanded by half its stroke width. */
export function aabbOfStrokes(inkList: readonly (readonly Pt[])[], strokeWidth: number): AABB | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of inkList) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (minX === Infinity) return null;
  const pad = Math.max(strokeWidth, 0) / 2;
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

/** Fast 4-comparison overlap test between a bounding box and eraser segment `ab` padded by `radius`. */
export function aabbOverlapsSegment(box: AABB, a: Pt, b: Pt, radius: number): boolean {
  const segMinX = (a.x < b.x ? a.x : b.x) - radius;
  const segMaxX = (a.x > b.x ? a.x : b.x) + radius;
  const segMinY = (a.y < b.y ? a.y : b.y) - radius;
  const segMaxY = (a.y > b.y ? a.y : b.y) + radius;
  return box.maxX >= segMinX && box.minX <= segMaxX && box.maxY >= segMinY && box.minY <= segMaxY;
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
  const segMinX = (a.x < b.x ? a.x : b.x) - reach;
  const segMaxX = (a.x > b.x ? a.x : b.x) + reach;
  const segMinY = (a.y < b.y ? a.y : b.y) - reach;
  const segMaxY = (a.y > b.y ? a.y : b.y) + reach;
  for (const stroke of inkList) {
    if (stroke.length === 1) {
      const p0 = stroke[0];
      if (p0.x >= segMinX && p0.x <= segMaxX && p0.y >= segMinY && p0.y <= segMaxY && pointToSegment(p0, a, b) <= reach) {
        return true;
      }
      continue;
    }
    for (let i = 1; i < stroke.length; i++) {
      const p = stroke[i - 1];
      const q = stroke[i];
      if ((p.x > q.x ? p.x : q.x) < segMinX || (p.x < q.x ? p.x : q.x) > segMaxX) continue;
      if ((p.y > q.y ? p.y : q.y) < segMinY || (p.y < q.y ? p.y : q.y) > segMaxY) continue;
      if (segmentToSegment(a, b, p, q) <= reach) return true;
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

const EPS = 1e-12;

/**
 * Exact closed-form interval `[t0, t1] ⊆ [0, 1]` where segment `P(t) = p + t*(q - p)` lies
 * within `reach` of eraser segment `ab` (a convex 2D capsule: Disk(a, r) ∪ Disk(b, r) ∪ Rect(ab, r)).
 * Zero loops, zero heap allocations on misses, exact to float64 precision.
 */
export function cutInterval(p: Pt, q: Pt, a: Pt, b: Pt, reach: number): [number, number] | null {
  if (reach < 0) return null;
  const r2 = reach * reach;
  const vx = q.x - p.x;
  const vy = q.y - p.y;
  const vv = vx * vx + vy * vy;

  let bestLo = 2;
  let bestHi = -1;

  const mergeDisk = (cx: number, cy: number) => {
    const fx = p.x - cx;
    const fy = p.y - cy;
    if (vv <= EPS) {
      if (fx * fx + fy * fy <= r2) {
        bestLo = 0;
        bestHi = 1;
      }
      return;
    }
    const hb = fx * vx + fy * vy;
    const c = fx * fx + fy * fy - r2;
    const disc = hb * hb - vv * c;
    if (disc < 0) return;
    const s = Math.sqrt(disc > 0 ? disc : 0);
    const lo = Math.max(0, (-hb - s) / vv);
    const hi = Math.min(1, (-hb + s) / vv);
    if (lo <= hi) {
      if (lo < bestLo) bestLo = lo;
      if (hi > bestHi) bestHi = hi;
    }
  };

  // 1. Disk centered at `a`.
  mergeDisk(a.x, a.y);

  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const len2 = ux * ux + uy * uy;
  if (len2 > EPS) {
    // 2. Disk centered at `b`.
    mergeDisk(b.x, b.y);

    // 3. Oriented rectangle along `ab`: 0 <= s(t) <= L and -reach <= w(t) <= reach.
    const len = Math.sqrt(len2);
    const dx = ux / len;
    const dy = uy / len;
    const nx = -dy;
    const ny = dx;

    const px = p.x - a.x;
    const py = p.y - a.y;
    const s0 = px * dx + py * dy;
    const ds = vx * dx + vy * dy;
    const w0 = px * nx + py * ny;
    const dw = vx * nx + vy * ny;

    let lo = 0;
    let hi = 1;
    let ok = true;

    // Clip to 0 <= s0 + ds * t <= len
    if (Math.abs(ds) <= EPS) {
      if (s0 < 0 || s0 > len) ok = false;
    } else {
      const tA = (0 - s0) / ds;
      const tB = (len - s0) / ds;
      lo = Math.max(lo, tA < tB ? tA : tB);
      hi = Math.min(hi, tA > tB ? tA : tB);
      if (lo > hi) ok = false;
    }

    // Clip to -reach <= w0 + dw * t <= reach
    if (ok) {
      if (Math.abs(dw) <= EPS) {
        if (w0 < -reach || w0 > reach) ok = false;
      } else {
        const tA = (-reach - w0) / dw;
        const tB = (reach - w0) / dw;
        lo = Math.max(lo, tA < tB ? tA : tB);
        hi = Math.min(hi, tA > tB ? tA : tB);
        if (lo > hi) ok = false;
      }
    }

    if (ok && lo <= hi) {
      if (lo < bestLo) bestLo = lo;
      if (hi > bestHi) bestHi = hi;
    }
  }

  return bestHi >= 0 ? [bestLo, bestHi] : null;
}

const lengthOf = (stroke: readonly Pt[]) => {
  let sum = 0;
  for (let i = 1; i < stroke.length; i++) {
    sum += Math.hypot(stroke[i].x - stroke[i - 1].x, stroke[i].y - stroke[i - 1].y);
  }
  return sum;
};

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
  const segMinX = (a.x < b.x ? a.x : b.x) - reach;
  const segMaxX = (a.x > b.x ? a.x : b.x) + reach;
  const segMinY = (a.y < b.y ? a.y : b.y) - reach;
  const segMaxY = (a.y > b.y ? a.y : b.y) + reach;

  let touched = false;
  const out: Pt[][] = [];
  for (const stroke of inkList) {
    if (!stroke.length) continue;
    if (stroke.length === 1) {
      const p0 = stroke[0];
      if (p0.x >= segMinX && p0.x <= segMaxX && p0.y >= segMinY && p0.y <= segMaxY && pointToSegment(p0, a, b) <= reach) {
        touched = true;
      } else {
        out.push(stroke as Pt[]);
      }
      continue;
    }
    const pieces: Pt[][] = [];
    let cut = false;
    const first = stroke[0];
    const firstHit =
      first.x >= segMinX &&
      first.x <= segMaxX &&
      first.y >= segMinY &&
      first.y <= segMaxY &&
      pointToSegment(first, a, b) <= reach;
    let cur: Pt[] = firstHit ? [] : [first];
    for (let i = 1; i < stroke.length; i++) {
      const p = stroke[i - 1];
      const q = stroke[i];
      const part =
        (p.x > q.x ? p.x : q.x) < segMinX ||
        (p.x < q.x ? p.x : q.x) > segMaxX ||
        (p.y > q.y ? p.y : q.y) < segMinY ||
        (p.y < q.y ? p.y : q.y) > segMaxY
          ? null
          : cutInterval(p, q, a, b, reach);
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
      out.push(stroke as Pt[]);
      continue;
    }
    touched = true;
    for (const piece of pieces) if (piece.length > 1 && lengthOf(piece) >= MIN_PIECE) out.push(piece);
  }
  return touched ? out : null;
}
