import { describe, expect, it } from "vitest";

import {
  appendInkSample,
  finishInkStroke,
  inkStrokesToSvgPath,
  inkStrokeToSvgPath,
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
