import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  APP_THEME_STORAGE_KEY,
  VIEWER_THEME_STORAGE_KEY,
  resolveInitialAppTheme,
  type ActiveTheme,
  type AppTheme,
} from "./theme";

function readInitialAppTheme(): AppTheme {
  if (typeof window === "undefined") return "light";
  try {
    return resolveInitialAppTheme({
      storedAppTheme: localStorage.getItem(APP_THEME_STORAGE_KEY),
      storedViewerTheme: localStorage.getItem(VIEWER_THEME_STORAGE_KEY),
      prefersDark: Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches),
    });
  } catch {
    return "light";
  }
}

interface ThemeContextValue {
  /** Global app theme shared across Login, Library, and Viewer (persisted). */
  theme: AppTheme;
  /** Set global Light or Dark theme. Clears any temporary viewer-only override. */
  setTheme: (theme: AppTheme) => void;
  /** Toggle global Light / Dark theme. */
  toggleTheme: () => void;
  /** The theme currently applied to `<html>` (includes Viewer-only Sepia when active). */
  effectiveTheme: ActiveTheme;
  /** Viewer-only temporary theme override (e.g. "sepia"); cleared when the viewer unmounts. */
  setViewerOverride: (theme: ActiveTheme | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<AppTheme>(readInitialAppTheme);
  const [viewerOverride, setViewerOverride] = useState<ActiveTheme | null>(null);

  const effectiveTheme: ActiveTheme = viewerOverride ?? theme;

  // Apply theme tokens on <html> so Radix portals, Sonner toasts, and remaining Bootstrap surfaces follow.
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", effectiveTheme);
    root.setAttribute("data-bs-theme", effectiveTheme === "dark" ? "dark" : "light");
    root.style.colorScheme = effectiveTheme === "dark" ? "dark" : "light";
  }, [effectiveTheme]);

  const setTheme = useCallback((next: AppTheme) => {
    try {
      localStorage.setItem(APP_THEME_STORAGE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
    setViewerOverride(null);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: AppTheme = prev === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(APP_THEME_STORAGE_KEY, next);
      } catch {
        /* ignore storage errors */
      }
      return next;
    });
    setViewerOverride(null);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme,
      toggleTheme,
      effectiveTheme,
      setViewerOverride,
    }),
    [theme, setTheme, toggleTheme, effectiveTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme() must be used inside <ThemeProvider>");
  return ctx;
}
