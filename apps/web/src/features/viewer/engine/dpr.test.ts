import { describe, expect, it } from "vitest";
import { effectiveStageDpr, MAX_TOUCH_STAGE_DPR } from "./dpr";

describe("effectiveStageDpr", () => {
  it("caps coarse-pointer (touch) devices at MAX_TOUCH_STAGE_DPR", () => {
    expect(MAX_TOUCH_STAGE_DPR).toBe(2);
    expect(effectiveStageDpr(1, true)).toBe(1);
    expect(effectiveStageDpr(1.5, true)).toBe(1.5);
    expect(effectiveStageDpr(2, true)).toBe(2);
    expect(effectiveStageDpr(2.625, true)).toBe(2);
    expect(effectiveStageDpr(3, true)).toBe(2);
    expect(effectiveStageDpr(3.5, true)).toBe(2);
  });

  it("passes raw DPR through unchanged on fine-pointer (desktop) devices", () => {
    expect(effectiveStageDpr(1, false)).toBe(1);
    expect(effectiveStageDpr(1.5, false)).toBe(1.5);
    expect(effectiveStageDpr(2, false)).toBe(2);
    expect(effectiveStageDpr(3, false)).toBe(3);
    expect(effectiveStageDpr(3.5, false)).toBe(3.5);
  });

  it("normalizes invalid or non-positive DPR values to 1", () => {
    for (const invalid of [0, -1, -3.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(effectiveStageDpr(invalid, true)).toBe(1);
      expect(effectiveStageDpr(invalid, false)).toBe(1);
    }
  });

  it("preserves positive sub-1 DPR values (browser zoom-out)", () => {
    expect(effectiveStageDpr(0.75, true)).toBe(0.75);
    expect(effectiveStageDpr(0.75, false)).toBe(0.75);
  });
});
