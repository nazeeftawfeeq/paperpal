import { describe, expect, it } from "vitest";
import { normalizePointerType, resolveTouchSelectionMode } from "./useTouchSelectionMode";

describe("useTouchSelectionMode helpers", () => {
  it("normalizes browser PointerEvent.pointerType values safely", () => {
    expect(normalizePointerType("touch")).toBe("touch");
    expect(normalizePointerType("mouse")).toBe("mouse");
    expect(normalizePointerType("pen")).toBe("pen");
    expect(normalizePointerType("")).toBeNull();
    expect(normalizePointerType("unknown")).toBeNull();
    expect(normalizePointerType(undefined)).toBeNull();
    expect(normalizePointerType(null)).toBeNull();
  });

  it("enables touch selection on phones and touch tablets on initial load and touch gestures", () => {
    expect(resolveTouchSelectionMode(true, null)).toBe(true);
    expect(resolveTouchSelectionMode(true, "touch")).toBe(true);
  });

  it("keeps desktop mouse/trackpad selection untouched", () => {
    expect(resolveTouchSelectionMode(false, null)).toBe(false);
    expect(resolveTouchSelectionMode(false, "mouse")).toBe(false);
  });

  it("switches smoothly between touch and mouse on an iPad with Magic Keyboard/trackpad", () => {
    // Starts in touch mode (coarse pointer), mouse drag switches to desktop floating bar,
    // finger touch switches straight back to touch handles + docked bar.
    expect(resolveTouchSelectionMode(true, null)).toBe(true);
    expect(resolveTouchSelectionMode(true, "mouse")).toBe(false);
    expect(resolveTouchSelectionMode(true, "touch")).toBe(true);
  });

  it("activates touch mode on touchscreen laptops when touched and reverts on mouse", () => {
    // Starts in desktop mode (fine pointer), touching the screen activates touch handles,
    // returning to mouse/trackpad restores desktop floating bar.
    expect(resolveTouchSelectionMode(false, null)).toBe(false);
    expect(resolveTouchSelectionMode(false, "touch")).toBe(true);
    expect(resolveTouchSelectionMode(false, "mouse")).toBe(false);
  });

  it("keeps touch handles available for stylus input on coarse tablets while leaving desktop stylus in desktop mode", () => {
    expect(resolveTouchSelectionMode(true, "pen")).toBe(true);
    expect(resolveTouchSelectionMode(false, "pen")).toBe(false);
  });
});
