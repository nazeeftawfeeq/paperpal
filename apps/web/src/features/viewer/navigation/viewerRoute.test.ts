import { describe, expect, it } from "vitest";
import type { ReadingState } from "../../../lib/api";
import {
  parsePageQueryParam,
  resolveInitialViewpoint,
  resolveViewerBackUrl,
} from "./viewerRoute";

const SAVED_CUSTOM: ReadingState = {
  page_index: 4,
  position_x: 0.15,
  position_y: 0.42,
  zoom: 1.5,
  zoom_mode: "custom",
  rotation: 90,
};

const SAVED_FIT_WIDTH: ReadingState = {
  page_index: 2,
  position_x: 0,
  position_y: 0.25,
  zoom: 1.2,
  zoom_mode: "fit-width",
  rotation: 0,
};

describe("resolveViewerBackUrl", () => {
  it("honours location.state.from when it targets /library", () => {
    expect(resolveViewerBackUrl({ folder: 3, my_role: "owner" }, { from: "/library/recent?q=transformer" })).toBe(
      "/library/recent?q=transformer",
    );
    expect(resolveViewerBackUrl({ folder: null, my_role: "viewer" }, { from: "/library" })).toBe("/library");
    expect(resolveViewerBackUrl({ folder: null, my_role: "owner" }, { from: "/library?q=cot" })).toBe("/library?q=cot");
  });

  it("ignores non-library or suspicious state.from values", () => {
    expect(resolveViewerBackUrl({ folder: 7, my_role: "owner" }, { from: "https://evil.example/library" })).toBe(
      "/library/f/7",
    );
    expect(resolveViewerBackUrl({ folder: 7, my_role: "owner" }, { from: "//evil.example" })).toBe("/library/f/7");
    expect(resolveViewerBackUrl({ folder: null, my_role: "commenter" }, { from: "/login" })).toBe("/library/shared");
  });

  it("falls back to owned folder, shared root, or /library", () => {
    expect(resolveViewerBackUrl({ folder: 12, my_role: "owner" }, null)).toBe("/library/f/12");
    expect(resolveViewerBackUrl({ folder: 12, my_role: "viewer" }, null)).toBe("/library/shared");
    expect(resolveViewerBackUrl({ folder: null, my_role: "commenter" }, null)).toBe("/library/shared");
    expect(resolveViewerBackUrl({ folder: null, my_role: "owner" }, null)).toBe("/library");
    expect(resolveViewerBackUrl(null, null)).toBe("/library");
  });
});

describe("parsePageQueryParam", () => {
  it("converts valid positive 1-based page numbers to 0-based page indices", () => {
    expect(parsePageQueryParam("1")).toBe(0);
    expect(parsePageQueryParam("14")).toBe(13);
    expect(parsePageQueryParam(" 5 ")).toBe(4);
  });

  it("rejects zero, negative, fractional, non-numeric, or missing values", () => {
    expect(parsePageQueryParam(null)).toBeUndefined();
    expect(parsePageQueryParam("")).toBeUndefined();
    expect(parsePageQueryParam("0")).toBeUndefined();
    expect(parsePageQueryParam("-2")).toBeUndefined();
    expect(parsePageQueryParam("3.5")).toBeUndefined();
    expect(parsePageQueryParam("14abc")).toBeUndefined();
    expect(parsePageQueryParam("abc")).toBeUndefined();
  });
});

describe("resolveInitialViewpoint", () => {
  it("jumps to clamped ?page=N at top-of-page while preserving saved zoom & rotation", () => {
    const vp = resolveInitialViewpoint({
      saved: SAVED_CUSTOM,
      initialPageIndex: 13,
      pageCount: 20,
      isCompact: false,
    });
    expect(vp).toEqual({
      pageIndex: 13,
      fractionX: 0,
      fractionY: 0,
      zoom: { level: 1.5 },
      rotation: 90,
      fromDeepLink: true,
    });

    // Clamps out-of-range page numbers to the last page
    const clamped = resolveInitialViewpoint({
      saved: SAVED_FIT_WIDTH,
      initialPageIndex: 999,
      pageCount: 10,
      isCompact: false,
    });
    expect(clamped?.pageIndex).toBe(9);
    expect(clamped?.zoom).toEqual({ mode: "fit-width" });
    expect(clamped?.fromDeepLink).toBe(true);
  });

  it("uses automatic zoom and 0 rotation for ?page=N when no saved state exists", () => {
    const vp = resolveInitialViewpoint({
      saved: null,
      initialPageIndex: 2,
      pageCount: 8,
      isCompact: false,
    });
    expect(vp).toEqual({
      pageIndex: 2,
      fractionX: 0,
      fractionY: 0,
      zoom: { mode: "automatic" },
      rotation: 0,
      fromDeepLink: true,
    });
  });

  it("falls back to fit-width on compact viewports when saved zoom_mode is custom", () => {
    const vp = resolveInitialViewpoint({
      saved: SAVED_CUSTOM,
      initialPageIndex: 1,
      pageCount: 10,
      isCompact: true,
    });
    expect(vp?.zoom).toEqual({ mode: "fit-width" });
  });

  it("preserves exact saved reading position when ?page=N is absent", () => {
    const vp = resolveInitialViewpoint({
      saved: SAVED_CUSTOM,
      pageCount: 10,
      isCompact: false,
    });
    expect(vp).toEqual({
      pageIndex: 4,
      fractionX: 0.15,
      fractionY: 0.42,
      zoom: { level: 1.5 },
      rotation: 90,
      fromDeepLink: false,
    });

    expect(resolveInitialViewpoint({ saved: null, pageCount: 10, isCompact: false })).toBeNull();
    expect(resolveInitialViewpoint({ saved: SAVED_CUSTOM, initialPageIndex: 1, pageCount: 0, isCompact: false })).toBeNull();
  });
});
