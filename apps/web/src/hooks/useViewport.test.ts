import { describe, expect, it } from "vitest";
import { canDockBothPanels, isOverlayTier, viewportTierForWidth } from "./useViewport";

describe("shared useViewport tier helpers", () => {
  it("maps widths to the four canonical breakpoints", () => {
    expect(viewportTierForWidth(375)).toBe("phone");
    expect(viewportTierForWidth(767)).toBe("phone");
    expect(viewportTierForWidth(768)).toBe("tablet-narrow");
    expect(viewportTierForWidth(899)).toBe("tablet-narrow");
    expect(viewportTierForWidth(900)).toBe("tablet-wide");
    expect(viewportTierForWidth(1199)).toBe("tablet-wide");
    expect(viewportTierForWidth(1200)).toBe("desktop");
    expect(viewportTierForWidth(1440)).toBe("desktop");
  });

  it("computes overlay and dual-docking capabilities", () => {
    expect(isOverlayTier("phone")).toBe(true);
    expect(isOverlayTier("tablet-narrow")).toBe(true);
    expect(isOverlayTier("tablet-wide")).toBe(false);
    expect(isOverlayTier("desktop")).toBe(false);

    expect(canDockBothPanels("phone")).toBe(false);
    expect(canDockBothPanels("tablet-narrow")).toBe(false);
    expect(canDockBothPanels("tablet-wide")).toBe(false);
    expect(canDockBothPanels("desktop")).toBe(true);
  });
});
