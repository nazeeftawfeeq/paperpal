import { describe, expect, it } from "vitest";
import {
  resolveAppTheme,
  resolveInitialAppTheme,
  resolveInitialThemePreference,
} from "./theme";

describe("resolveInitialThemePreference", () => {
  it("keeps explicit light, dark, or system preference", () => {
    expect(resolveInitialThemePreference({ storedAppTheme: "dark", storedViewerTheme: "light" })).toBe("dark");
    expect(resolveInitialThemePreference({ storedAppTheme: "light", storedViewerTheme: "dark" })).toBe("light");
    expect(resolveInitialThemePreference({ storedAppTheme: "system", storedViewerTheme: "dark" })).toBe("system");
  });

  it("falls back to legacy pp-viewer-theme when light or dark, ignoring sepia", () => {
    expect(resolveInitialThemePreference({ storedAppTheme: null, storedViewerTheme: "dark" })).toBe("dark");
    expect(resolveInitialThemePreference({ storedAppTheme: null, storedViewerTheme: "light" })).toBe("light");
    expect(resolveInitialThemePreference({ storedAppTheme: null, storedViewerTheme: "sepia" })).toBe("system");
  });

  it("defaults to system when nothing valid is stored", () => {
    expect(resolveInitialThemePreference({ storedAppTheme: null, storedViewerTheme: null })).toBe("system");
  });
});

describe("resolveAppTheme", () => {
  it("follows system preference only when preference is system", () => {
    expect(resolveAppTheme("system", true)).toBe("dark");
    expect(resolveAppTheme("system", false)).toBe("light");
    expect(resolveAppTheme("light", true)).toBe("light");
    expect(resolveAppTheme("dark", false)).toBe("dark");
  });
});

describe("resolveInitialAppTheme", () => {
  it("prefers persisted pp-theme when valid", () => {
    expect(resolveInitialAppTheme({ storedAppTheme: "dark", storedViewerTheme: "light", prefersDark: false })).toBe("dark");
    expect(resolveInitialAppTheme({ storedAppTheme: "light", storedViewerTheme: "dark", prefersDark: true })).toBe("light");
    expect(resolveInitialAppTheme({ storedAppTheme: "system", storedViewerTheme: "light", prefersDark: true })).toBe("dark");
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
