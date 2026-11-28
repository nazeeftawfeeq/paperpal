export const APP_THEMES = ["light", "dark"] as const;
export type AppTheme = (typeof APP_THEMES)[number];
export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ActiveTheme = AppTheme | "sepia";

export const APP_THEME_STORAGE_KEY = "pp-theme";
export const VIEWER_THEME_STORAGE_KEY = "pp-viewer-theme";

/** Resolve stored theme preference ("light" | "dark" | "system"), falling back to legacy viewer theme or "system". */
export function resolveInitialThemePreference(opts: {
  storedAppTheme: string | null;
  storedViewerTheme: string | null;
}): ThemePreference {
  if (
    opts.storedAppTheme === "light" ||
    opts.storedAppTheme === "dark" ||
    opts.storedAppTheme === "system"
  ) {
    return opts.storedAppTheme;
  }
  if (opts.storedViewerTheme === "light" || opts.storedViewerTheme === "dark") {
    return opts.storedViewerTheme;
  }
  return "system";
}

/** Resolve a ThemePreference ("light" | "dark" | "system") to a concrete Light/Dark AppTheme. */
export function resolveAppTheme(preference: ThemePreference, prefersDark: boolean): AppTheme {
  if (preference === "system") {
    return prefersDark ? "dark" : "light";
  }
  return preference;
}

/** Resolve initial Light/Dark app theme from storage (with legacy viewer-theme fallback) or system preference. */
export function resolveInitialAppTheme(opts: {
  storedAppTheme: string | null;
  storedViewerTheme: string | null;
  prefersDark: boolean;
}): AppTheme {
  return resolveAppTheme(resolveInitialThemePreference(opts), opts.prefersDark);
}
