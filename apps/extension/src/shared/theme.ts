/**
 * Extension Light / Dark / System theme controller.
 * Persists preference in `chrome.storage.local` under `themePreference` and applies
 * `data-theme="light" | "dark"` + `color-scheme` to `<html>`.
 */

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'themePreference';

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ResolvedTheme {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return Boolean(window.matchMedia('(prefers-color-scheme: dark)').matches);
}

export function applyThemeToDocument(
  resolved: ResolvedTheme,
  root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null
): void {
  if (!root) return;
  root.setAttribute('data-theme', resolved);
  root.style.colorScheme = resolved;
}

export async function loadThemePreference(): Promise<ThemePreference> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const result = await chrome.storage.local.get([THEME_STORAGE_KEY]);
      const raw = result[THEME_STORAGE_KEY];
      if (isThemePreference(raw)) return raw;
    }
  } catch {
    // Fall back to system if storage is unavailable
  }
  return 'system';
}

export async function saveThemePreference(preference: ThemePreference): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [THEME_STORAGE_KEY]: preference });
  }
}

export interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
}

/**
 * Bootstrap theme on document load, subscribe to `prefers-color-scheme` and
 * `chrome.storage.onChanged`, and return an unsubscribe cleanup function.
 */
export function initTheme(onChange?: (state: ThemeState) => void): () => void {
  let currentPreference: ThemePreference = 'system';
  let systemDark = getSystemPrefersDark();
  let disposed = false;

  const notify = () => {
    if (disposed) return;
    const resolved = resolveTheme(currentPreference, systemDark);
    applyThemeToDocument(resolved);
    onChange?.({ preference: currentPreference, resolved });
  };

  // Apply system preference immediately to prevent light flash in dark mode
  notify();

  void loadThemePreference().then((stored) => {
    if (disposed) return;
    currentPreference = stored;
    notify();
  });

  const mediaQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

  const handleMediaChange = (event: MediaQueryListEvent) => {
    systemDark = event.matches;
    if (currentPreference === 'system') {
      notify();
    }
  };
  mediaQuery?.addEventListener?.('change', handleMediaChange);

  const handleStorageChange = (
    changes: { [key: string]: chrome.storage.StorageChange },
    areaName: string
  ) => {
    if (areaName !== 'local') return;
    const change = changes[THEME_STORAGE_KEY];
    if (!change) return;
    currentPreference = isThemePreference(change.newValue) ? change.newValue : 'system';
    notify();
  };

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener(handleStorageChange);
  }

  return () => {
    disposed = true;
    mediaQuery?.removeEventListener?.('change', handleMediaChange);
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(handleStorageChange);
    }
  };
}
