import { describe, expect, it } from "vitest";
import {
  canDockBothPanels,
  effectiveRightPanelWidth,
  initialOpenPanels,
  isOverlayTier,
  maxRightPanelWidth,
  PANEL_MIN,
  RAIL_PANEL_WIDTH,
  viewportTierForWidth,
} from "./layout";

describe("viewer responsive layout tiers", () => {
  it("classifies viewport widths into the four tiers", () => {
    expect(viewportTierForWidth(390)).toBe("phone");
    expect(viewportTierForWidth(767)).toBe("phone");
    expect(viewportTierForWidth(768)).toBe("tablet-narrow");
    expect(viewportTierForWidth(820)).toBe("tablet-narrow");
    expect(viewportTierForWidth(899)).toBe("tablet-narrow");
    expect(viewportTierForWidth(900)).toBe("tablet-wide");
    expect(viewportTierForWidth(1024)).toBe("tablet-wide");
    expect(viewportTierForWidth(1199)).toBe("tablet-wide");
    expect(viewportTierForWidth(1200)).toBe("desktop");
    expect(viewportTierForWidth(1440)).toBe("desktop");
  });

  it("identifies overlay tiers and dual-docking tiers", () => {
    expect(isOverlayTier("phone")).toBe(true);
    expect(isOverlayTier("tablet-narrow")).toBe(true);
    expect(isOverlayTier("tablet-wide")).toBe(false);
    expect(isOverlayTier("desktop")).toBe(false);

    expect(canDockBothPanels("phone")).toBe(false);
    expect(canDockBothPanels("tablet-narrow")).toBe(false);
    expect(canDockBothPanels("tablet-wide")).toBe(false);
    expect(canDockBothPanels("desktop")).toBe(true);
  });

  it("resolves initial open panels per tier without auto-opening both below desktop", () => {
    expect(initialOpenPanels({ tier: "phone", storedRailOpen: true, storedPanelOpen: true })).toEqual({
      railOpen: false,
      panelOpen: false,
    });
    expect(initialOpenPanels({ tier: "tablet-narrow", storedRailOpen: true, storedPanelOpen: true })).toEqual({
      railOpen: false,
      panelOpen: false,
    });
    expect(initialOpenPanels({ tier: "tablet-wide", storedRailOpen: true, storedPanelOpen: true })).toEqual({
      railOpen: false,
      panelOpen: true,
    });
    expect(initialOpenPanels({ tier: "tablet-wide", storedRailOpen: true, storedPanelOpen: false })).toEqual({
      railOpen: true,
      panelOpen: false,
    });
    expect(initialOpenPanels({ tier: "desktop", storedRailOpen: true, storedPanelOpen: true })).toEqual({
      railOpen: true,
      panelOpen: true,
    });
  });

  it("clamps right-panel width to keep the PDF canvas usable on desktop and tablet", () => {
    // 1200px desktop with left sidebar (264px) open: canvas needs >= 360px -> max right = 576px.
    expect(maxRightPanelWidth({ viewportWidth: 1200, tier: "desktop", leftDockedOpen: true })).toBe(1200 - RAIL_PANEL_WIDTH - 360);
    expect(
      effectiveRightPanelWidth({ viewportWidth: 1200, tier: "desktop", preferredWidth: 680, leftDockedOpen: true }),
    ).toBe(576);
    expect(
      effectiveRightPanelWidth({ viewportWidth: 1440, tier: "desktop", preferredWidth: 400, leftDockedOpen: true }),
    ).toBe(400);

    // 1024px tablet-wide: canvas needs >= 420px -> max right = 604px.
    expect(maxRightPanelWidth({ viewportWidth: 1024, tier: "tablet-wide", leftDockedOpen: false })).toBe(604);
    expect(
      effectiveRightPanelWidth({ viewportWidth: 920, tier: "tablet-wide", preferredWidth: 560, leftDockedOpen: false }),
    ).toBe(500);

    // 820px tablet-narrow: overlay drawer capped at 420px.
    expect(
      effectiveRightPanelWidth({ viewportWidth: 820, tier: "tablet-narrow", preferredWidth: 600, leftDockedOpen: false }),
    ).toBe(420);
    expect(
      effectiveRightPanelWidth({ viewportWidth: 820, tier: "tablet-narrow", preferredWidth: 280, leftDockedOpen: false }),
    ).toBe(PANEL_MIN);
  });
});
