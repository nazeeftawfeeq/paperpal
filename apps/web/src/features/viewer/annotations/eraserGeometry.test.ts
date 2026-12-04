import { describe, expect, it } from "vitest";

import {
  aabbOfStrokes,
  aabbOverlapsSegment,
  cutInk,
  cutInterval,
  eraserHits,
  hitsInk,
  hitsQuads,
  pointToSegment,
  segmentToSegment,
  type Quad,
} from "./eraserGeometry";

const p = (x: number, y: number) => ({ x, y });
const quad = (x0: number, y0: number, x1: number, y1: number): Quad => ({
  upperLeft: p(x0, y0),
  upperRight: p(x1, y0),
  lowerLeft: p(x0, y1),
  lowerRight: p(x1, y1),
});

describe("geometry", () => {
  it("measures a point against a segment, including past its ends", () => {
    expect(pointToSegment(p(5, 3), p(0, 0), p(10, 0))).toBe(3);
    expect(pointToSegment(p(13, 4), p(0, 0), p(10, 0))).toBe(5);
    expect(pointToSegment(p(1, 1), p(0, 0), p(0, 0))).toBeCloseTo(Math.SQRT2);
  });

  it("gives 0 for crossing segments and the gap otherwise", () => {
    expect(segmentToSegment(p(0, -5), p(0, 5), p(-5, 0), p(5, 0))).toBe(0);
    expect(segmentToSegment(p(0, 0), p(10, 0), p(0, 4), p(10, 4))).toBe(4);
    expect(segmentToSegment(p(0, 0), p(10, 0), p(5, 0), p(20, 0))).toBe(0); // overlapping, collinear
  });
});

describe("hitsInk", () => {
  const stroke = [[p(100, 100), p(200, 100), p(200, 200)]];

  it("hits when the path crosses a stroke between two samples", () => {
    // Both samples are far from the stroke; the path between them crosses it.
    expect(hitsInk(stroke, 2, p(150, 50), p(150, 150), 1)).toBe(true);
  });

  it("counts the stroke's width and the eraser's radius", () => {
    expect(hitsInk(stroke, 2, p(150, 105), p(160, 105), 3)).toBe(false); // 5 away, reach 4
    expect(hitsInk(stroke, 4, p(150, 105), p(160, 105), 3)).toBe(true); // reach 5
  });

  it("misses a path that stays clear", () => {
    expect(hitsInk(stroke, 2, p(0, 0), p(50, 50), 4)).toBe(false);
  });

  it("hits a single-point stroke (a dot)", () => {
    expect(hitsInk([[p(10, 10)]], 4, p(0, 13), p(20, 13), 2)).toBe(true);
  });
});

describe("hitsQuads", () => {
  const quads = [quad(72, 90, 300, 104), quad(72, 106, 250, 120)];

  it("hits a sample inside a quad", () => {
    expect(hitsQuads(quads, p(100, 95), p(100, 95), 0)).toBe(true);
  });

  it("hits a path that passes through a quad without a sample inside it", () => {
    expect(hitsQuads(quads, p(280, 60), p(280, 140), 0)).toBe(true);
  });

  it("hits near an edge within the radius, and not beyond it", () => {
    expect(hitsQuads(quads, p(305, 95), p(310, 95), 6)).toBe(true);
    expect(hitsQuads(quads, p(305, 95), p(310, 95), 4)).toBe(false);
  });

  it("works on a turned quad", () => {
    const turned: Quad = { upperLeft: p(0, 10), upperRight: p(10, 0), lowerRight: p(20, 10), lowerLeft: p(10, 20) };
    expect(hitsQuads([turned], p(10, 10), p(10, 10), 0)).toBe(true);
    expect(hitsQuads([turned], p(1, 1), p(1, 1), 0)).toBe(false);
  });
});

describe("eraserHits", () => {
  it("dispatches on the subtype", () => {
    expect(eraserHits({ subtype: "ink", inkList: [[p(0, 0), p(10, 0)]], strokeWidth: 2 }, p(5, -5), p(5, 5), 1)).toBe(true);
    expect(eraserHits({ subtype: "highlight", quadPoints: [quad(0, 0, 10, 10)] }, p(5, 5), p(5, 5), 0)).toBe(true);
  });
});

describe("eraserHits on other text markup", () => {
  it("reaches underlines, strike-throughs and squiggles by their quads", () => {
    for (const subtype of ["underline", "strikeout", "squiggly"] as const) {
      expect(eraserHits({ subtype, quadPoints: [quad(0, 0, 10, 10)] }, p(5, 5), p(5, 5), 0)).toBe(true);
    }
  });
});

describe("cutInterval", () => {
  it("is the part of a segment within reach of the path", () => {
    // A horizontal stroke from x=0 to x=100, crossed by a vertical path at x=50, reach 5.
    const cut = cutInterval(p(0, 0), p(100, 0), p(50, -20), p(50, 20), 5);
    expect(cut?.[0]).toBeCloseTo(0.45, 3);
    expect(cut?.[1]).toBeCloseTo(0.55, 3);
  });
  it("is null when the path stays out of reach, and whole when it covers the segment", () => {
    expect(cutInterval(p(0, 0), p(100, 0), p(50, 10), p(60, 10), 5)).toBeNull();
    expect(cutInterval(p(0, 0), p(10, 0), p(-5, 0), p(15, 0), 2)).toEqual([0, 1]);
  });
});

describe("cutInk", () => {
  const line = [[p(0, 0), p(100, 0)]];

  it("splits a stroke the path crosses into the pieces either side", () => {
    const out = cutInk(line, 2, p(50, -20), p(50, 20), 4)!;
    expect(out).toHaveLength(2);
    expect(out[0][0]).toEqual(p(0, 0));
    expect(out[0][1].x).toBeCloseTo(45, 2);
    expect(out[1][0].x).toBeCloseTo(55, 2);
    expect(out[1][1]).toEqual(p(100, 0));
  });

  it("cuts between two far-apart points (a long straight segment)", () => {
    const out = cutInk([[p(0, 0), p(10, 0), p(200, 0)]], 1, p(100, -10), p(100, 10), 2)!;
    expect(out.map((s) => s.length)).toEqual([3, 2]);
    expect(out[0][2].x).toBeCloseTo(97.5, 2);
  });

  it("trims an end and drops specks", () => {
    const out = cutInk(line, 2, p(-10, 0), p(99.5, 0), 3)!;
    expect(out).toEqual([]);
    const end = cutInk(line, 0, p(90, -5), p(90, 5), 2)!;
    expect(end).toHaveLength(2);
    expect(end[1][0].x).toBeCloseTo(92, 2);
  });

  it("leaves strokes it doesn't touch alone and is null when it touches none", () => {
    const strokes = [[p(0, 0), p(100, 0)], [p(0, 50), p(0.2, 50)]];
    expect(cutInk(strokes, 2, p(50, 20), p(60, 20), 3)).toBeNull();
    const out = cutInk(strokes, 2, p(50, -5), p(50, 5), 3)!;
    // The short second stroke isn't touched, so it stays even though it is a speck.
    expect(out).toHaveLength(3);
    expect(out[2]).toEqual([p(0, 50), p(0.2, 50)]);
  });

  it("removes a dot it covers", () => {
    expect(cutInk([[p(10, 10)]], 4, p(10, 12), p(10, 12), 1)).toEqual([]);
    expect(cutInk([[p(10, 10)]], 4, p(30, 30), p(30, 30), 1)).toBeNull();
  });
});

describe("closed-form cutInterval & AABB helpers", () => {
  it("handles degenerate zero-length eraser clicks, zero-length segments, and diagonal capsules", () => {
    // Stationary eraser click at (50, 0) with reach 10 on segment (0,0)-(100,0).
    const click = cutInterval(p(0, 0), p(100, 0), p(50, 0), p(50, 0), 10)!;
    expect(click[0]).toBeCloseTo(0.4, 6);
    expect(click[1]).toBeCloseTo(0.6, 6);

    // Zero-length stroke segment inside vs outside reach.
    expect(cutInterval(p(5, 5), p(5, 5), p(0, 5), p(10, 5), 1)).toEqual([0, 1]);
    expect(cutInterval(p(5, 8), p(5, 8), p(0, 5), p(10, 5), 2)).toBeNull();

    // Grazing tangent (distance == reach).
    const tangent = cutInterval(p(0, 5), p(100, 5), p(50, 0), p(50, 0), 5)!;
    expect(tangent[0]).toBeCloseTo(0.5, 6);
    expect(tangent[1]).toBeCloseTo(0.5, 6);

    // Zero reach crossing segment.
    const crossZero = cutInterval(p(0, 0), p(10, 10), p(0, 10), p(10, 0), 0)!;
    expect(crossZero[0]).toBeCloseTo(0.5, 6);
    expect(crossZero[1]).toBeCloseTo(0.5, 6);
  });

  it("matches exact pointToSegment distance across 500 deterministic random capsules", () => {
    let seed = 0x12345678;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const rpt = () => p((rand() - 0.5) * 200, (rand() - 0.5) * 200);

    for (let i = 0; i < 500; i++) {
      const sp = rpt();
      const sq = rpt();
      const ea = rpt();
      const eb = i % 10 === 0 ? { ...ea } : rpt();
      const reach = 1 + rand() * 25;
      const got = cutInterval(sp, sq, ea, eb, reach);
      const distAt = (t: number) =>
        pointToSegment(p(sp.x + (sq.x - sp.x) * t, sp.y + (sq.y - sp.y) * t), ea, eb);

      if (!got) {
        // Verify sampled points along segment all stay outside reach.
        for (let k = 0; k <= 20; k++) {
          expect(distAt(k / 20)).toBeGreaterThan(reach - 1e-6);
        }
      } else {
        const [t0, t1] = got;
        expect(t0).toBeGreaterThanOrEqual(0);
        expect(t1).toBeLessThanOrEqual(1);
        expect(t0).toBeLessThanOrEqual(t1 + 1e-9);
        // Endpoints of cut interval must be within reach, and just outside must exceed reach.
        expect(distAt((t0 + t1) / 2)).toBeLessThanOrEqual(reach + 1e-6);
        if (t0 > 1e-4) expect(distAt(Math.max(0, t0 - 1e-3))).toBeGreaterThan(reach - 1e-4);
        if (t1 < 1 - 1e-4) expect(distAt(Math.min(1, t1 + 1e-3))).toBeGreaterThan(reach - 1e-4);
      }
    }
  });

  it("computes tight stroke AABBs and fast segment overlap checks", () => {
    expect(aabbOfStrokes([], 2)).toBeNull();
    const box = aabbOfStrokes([[p(10, 20), p(50, 40)]], 4)!;
    expect(box).toEqual({ minX: 8, minY: 18, maxX: 52, maxY: 42 });
    expect(aabbOverlapsSegment(box, p(0, 0), p(5, 5), 2)).toBe(false);
    expect(aabbOverlapsSegment(box, p(0, 0), p(6, 16), 3)).toBe(true);
  });
});
