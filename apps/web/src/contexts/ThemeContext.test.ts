import { describe, expect, it } from "vitest";
import { resolveInitialAppTheme } from "./theme";

describe("resolveInitialAppTheme", () => {
  it("prefers persisted pp-theme when valid", () => {
    expect(resolveInitialAppTheme({ storedAppTheme: "dark", storedViewerTheme: "light", prefersDark: false })).toBe("dark");
    expect(resolveInitialAppTheme({ storedAppTheme: "light", storedViewerTheme: "dark", prefersDark: true })).toBe("light");
  });

  it("falls back to legacy pp-viewer-theme when light or dark, ignoring sepia", () => {
    expect(resolveInitialAppTheme({ storedAppTheme: null, storedViewerTheme: "dark", prefersDark: false })).toBe("dark");
    expect(resolveInitialAppTheme({ storedAppTheme: null, storedViewerTheme: "light", prefersDark: true })).toBe("light");
    expect(resolveInitialAppTheme({ storedAppTheme: null, storedViewerTheme: "sepia", prefersDark: true })).toBe("dark");
    expect(resolveInitialAppTheme({ storedAppTheme: null, storedViewerTheme: "sepia", prefersDark: false })).toBe("light");
  });

  it("uses system preference when nothing valid is stored", () => {
    expect(resolveInitialAppTheme({ storedAppTheme: null, storedViewerTheme: null, prefersDark: true })).toBe("dark");
    expect(resolveInitialAppTheme({ storedAppTheme: null, storedViewerTheme: null, prefersDark: false })).toBe("light");
  });
});
