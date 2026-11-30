import { describe, expect, it } from "vitest";
import { APP_TITLE, formatPageTitle } from "./usePageTitle";

describe("formatPageTitle", () => {
  it("falls back to the default app title when empty or nullish", () => {
    expect(formatPageTitle()).toBe(APP_TITLE);
    expect(formatPageTitle(null)).toBe(APP_TITLE);
    expect(formatPageTitle("")).toBe(APP_TITLE);
    expect(formatPageTitle("   ")).toBe(APP_TITLE);
  });

  it("formats route-specific titles with a middle dot separator", () => {
    expect(formatPageTitle("My Library")).toBe("My Library · PaperPal");
    expect(formatPageTitle("  AlphaFold  ")).toBe("AlphaFold · PaperPal");
    expect(formatPageTitle("Connect Extension")).toBe("Connect Extension · PaperPal");
  });
});
