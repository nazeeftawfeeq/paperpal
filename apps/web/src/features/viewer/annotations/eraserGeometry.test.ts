import { describe, expect, it } from "vitest";

import { eraserHits, hitsInk, hitsQuads, pointToSegment, segmentToSegment, type Quad } from "./eraserGeometry";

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
