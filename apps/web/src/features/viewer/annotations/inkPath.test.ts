import { describe, expect, it } from "vitest";

import {
  appendInkSample,
  clampPointToPage,
  clipSegmentToPage,
  finishInkStroke,
  inkStrokesToSvgPath,
  inkStrokeToSvgPath,
  isInsidePage,
  MIN_SAMPLE_DISTANCE_PT,
} from "./inkPath";

describe("appendInkSample and finishInkStroke", () => {
  it("keeps the first point and skips micro-jitter smaller than MIN_SAMPLE_DISTANCE_PT", () => {
    const s0 = appendInkSample([], { x: 10, y: 20 });
    expect(s0).toEqual([{ x: 10, y: 20 }]);

    // Micro-move below threshold returns the exact same array reference.
    const s1 = appendInkSample(s0, { x: 10 + MIN_SAMPLE_DISTANCE_PT * 0.5, y: 20 });
    expect(s1).toBe(s0);

    // Move at or above threshold is appended.
    const s2 = appendInkSample(s1, { x: 12, y: 20 });
    expect(s2).toEqual([
      { x: 10, y: 20 },
      { x: 12, y: 20 },
    ]);
  });

  it("captures the final lift point even when closer than MIN_SAMPLE_DISTANCE_PT", () => {
    const stroke = finishInkStroke([{ x: 10, y: 20 }], { x: 10.3, y: 20 });
    expect(stroke).toEqual([
      { x: 10, y: 20 },
      { x: 10.3, y: 20 },
    ]);

    // Identical lift point is not duplicated.
    expect(finishInkStroke([{ x: 10, y: 20 }], { x: 10, y: 20 })).toEqual([{ x: 10, y: 20 }]);
  });
});

describe("inkStrokeToSvgPath", () => {
  it("handles empty, single-point dot, and two-point segment strokes", () => {
    expect(inkStrokeToSvgPath([])).toBe("");
    expect(inkStrokeToSvgPath([{ x: 12.345, y: 56.789 }])).toBe("M12.35 56.79 l0.01 0");
    expect(
      inkStrokeToSvgPath([
        { x: 0, y: 0 },
        { x: 10, y: 20 },
      ]),
    ).toBe("M0 0 L10 20");
  });

  it("uses local quadratic midpoint curves that start and end on the exact endpoints", () => {
    const d = inkStrokeToSvgPath([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 20, y: 10 },
    ]);
    expect(d).toBe("M0 0 L5 0 Q10 0 10 5 Q10 10 15 10 L20 10");
  });

  it("is strictly prefix-stable as new samples arrive (no retro-active shift while drawing)", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 2 },
      { x: 20, y: 8 },
      { x: 30, y: 4 },
      { x: 40, y: 12 },
    ];
    const during = inkStrokeToSvgPath(pts.slice(0, 4));
    const after = inkStrokeToSvgPath(pts);
    // Everything before the trailing endpoint segment ("L30 4") is identical.
    const prefix = during.slice(0, during.lastIndexOf(" L"));
    expect(after.startsWith(prefix)).toBe(true);
  });

  it("joins multiple strokes cleanly", () => {
    const combined = inkStrokesToSvgPath([
      [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ],
      [],
      [{ x: 10, y: 10 }],
    ]);
    expect(combined).toBe("M0 0 L5 5 M10 10 l0.01 0");
  });
});

describe("page boundary clipping", () => {
  const page = { width: 612, height: 792 };

  it("checks inside-page membership and clamps coordinates", () => {
    expect(isInsidePage({ x: 0, y: 0 }, page)).toBe(true);
    expect(isInsidePage({ x: 612, y: 792 }, page)).toBe(true);
    expect(isInsidePage({ x: -0.1, y: 100 }, page)).toBe(false);
    expect(isInsidePage({ x: 100, y: 800 }, page)).toBe(false);

    expect(clampPointToPage({ x: -25, y: 900 }, page)).toEqual({ x: 0, y: 792 });
    expect(clampPointToPage({ x: 700, y: -10 }, page)).toEqual({ x: 612, y: 0 });
  });

  it("keeps interior segments untouched", () => {
    const res = clipSegmentToPage({ x: 50, y: 60 }, { x: 200, y: 300 }, page);
    expect(res).toEqual({
      start: { x: 50, y: 60 },
      end: { x: 200, y: 300 },
      clippedStart: false,
      clippedEnd: false,
    });
  });

  it("clips a segment exiting across the right or left edge at the exact intersection", () => {
    const right = clipSegmentToPage({ x: 500, y: 100 }, { x: 724, y: 212 }, page)!;
    expect(right.clippedStart).toBe(false);
    expect(right.clippedEnd).toBe(true);
    expect(right.start).toEqual({ x: 500, y: 100 });
    expect(right.end.x).toBe(612);
    expect(right.end.y).toBeCloseTo(156, 6);

    const left = clipSegmentToPage({ x: 100, y: 200 }, { x: -100, y: 400 }, page)!;
    expect(left.clippedStart).toBe(false);
    expect(left.clippedEnd).toBe(true);
    expect(left.end.x).toBe(0);
    expect(left.end.y).toBeCloseTo(300, 6);
  });

  it("clips a segment re-entering from outside and a diagonal corner-crossing swipe", () => {
    const reenter = clipSegmentToPage({ x: -50, y: 100 }, { x: 50, y: 100 }, page)!;
    expect(reenter).toEqual({
      start: { x: 0, y: 100 },
      end: { x: 50, y: 100 },
      clippedStart: true,
      clippedEnd: false,
    });

    // Diagonal swipe cutting across the top-left corner from outside to outside.
    const corner = clipSegmentToPage({ x: -20, y: 40 }, { x: 40, y: -20 }, page)!;
    expect(corner.clippedStart).toBe(true);
    expect(corner.clippedEnd).toBe(true);
    expect(corner.start.x).toBe(0);
    expect(corner.start.y).toBeCloseTo(20, 6);
    expect(corner.end.x).toBeCloseTo(20, 6);
    expect(corner.end.y).toBe(0);
  });

  it("returns null for segments completely outside the page", () => {
    expect(clipSegmentToPage({ x: -100, y: 50 }, { x: -10, y: 500 }, page)).toBeNull();
    expect(clipSegmentToPage({ x: 650, y: 0 }, { x: 700, y: 900 }, page)).toBeNull();
    expect(clipSegmentToPage({ x: 100, y: -50 }, { x: 500, y: -10 }, page)).toBeNull();
  });
});
