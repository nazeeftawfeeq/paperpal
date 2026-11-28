import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  APP_THEME_STORAGE_KEY,
  VIEWER_THEME_STORAGE_KEY,
  resolveAppTheme,
  resolveInitialThemePreference,
  type ActiveTheme,
  type AppTheme,
  type ThemePreference,
} from "./theme";

function readInitialPreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    return resolveInitialThemePreference({
      storedAppTheme: localStorage.getItem(APP_THEME_STORAGE_KEY),
      storedViewerTheme: localStorage.getItem(VIEWER_THEME_STORAGE_KEY),
    });
  } catch {
    return "system";
  }
}

function readSystemPrefersDark(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches);
}

interface ThemeContextValue {
  /** Resolved Light/Dark app theme shared across Login, Library, and Viewer. */
  theme: AppTheme;
  /** User's saved theme preference ("light", "dark", or "system"). */
  preference: ThemePreference;
  /** Set theme preference ("light", "dark", or "system"). Clears any temporary viewer-only override. */
  setPreference: (preference: ThemePreference) => void;
  /** Set global Light or Dark theme. Clears any temporary viewer-only override. */
  setTheme: (theme: AppTheme) => void;
  /** Toggle global Light / Dark theme (persists explicit opposite of current resolved theme). */
  toggleTheme: () => void;
  /** The theme currently applied to `<html>` (includes Viewer-only Sepia when active). */
  effectiveTheme: ActiveTheme;
  /** Viewer-only temporary theme override (e.g. "sepia"); cleared when the viewer unmounts. */
  setViewerOverride: (theme: ActiveTheme | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readInitialPreference);
  const [systemDark, setSystemDark] = useState<boolean>(readSystemPrefersDark);
  const [viewerOverride, setViewerOverride] = useState<ActiveTheme | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const theme: AppTheme = resolveAppTheme(preference, systemDark);
  const effectiveTheme: ActiveTheme = viewerOverride ?? theme;

  // Apply theme tokens on <html> so Radix portals and Sonner toasts follow.
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", effectiveTheme);
    root.style.colorScheme = effectiveTheme === "dark" ? "dark" : "light";
  }, [effectiveTheme]);

  const setPreference = useCallback((next: ThemePreference) => {
    try {
      localStorage.setItem(APP_THEME_STORAGE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
    setViewerOverride(null);
    setPreferenceState(next);
  }, []);

  const setTheme = useCallback(
    (next: AppTheme) => {
      setPreference(next);
    },
    [setPreference],
  );

  const toggleTheme = useCallback(() => {
    const next: AppTheme = theme === "dark" ? "light" : "dark";
    setPreference(next);
  }, [theme, setPreference]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      preference,
      setPreference,
      setTheme,
      toggleTheme,
      effectiveTheme,
      setViewerOverride,
    }),
    [theme, preference, setPreference, setTheme, toggleTheme, effectiveTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme() must be used inside <ThemeProvider>");
  return ctx;
}
