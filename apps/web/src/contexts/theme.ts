export const APP_THEMES = ["light", "dark"] as const;
export type AppTheme = (typeof APP_THEMES)[number];
export type ActiveTheme = AppTheme | "sepia";

export const APP_THEME_STORAGE_KEY = "pp-theme";
export const VIEWER_THEME_STORAGE_KEY = "pp-viewer-theme";

/** Resolve initial Light/Dark app theme from storage (with legacy viewer-theme fallback) or system preference. */
export function resolveInitialAppTheme(opts: {
  storedAppTheme: string | null;
  storedViewerTheme: string | null;
  prefersDark: boolean;
}): AppTheme {
  if (opts.storedAppTheme === "light" || opts.storedAppTheme === "dark") {
    return opts.storedAppTheme;
  }
  if (opts.storedViewerTheme === "light" || opts.storedViewerTheme === "dark") {
    return opts.storedViewerTheme;
  }
  return opts.prefersDark ? "dark" : "light";
}
