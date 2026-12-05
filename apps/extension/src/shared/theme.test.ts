import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  applyThemeToDocument,
  initTheme,
  resolveTheme,
  saveThemePreference,
  THEME_STORAGE_KEY,
} from './theme';
import { installChromeMock } from '../test/chromeMock';

describe('theme controller', () => {
  let mediaListeners: Array<(e: MediaQueryListEvent) => void>;
  let currentMatches: boolean;

  beforeEach(() => {
    installChromeMock();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.colorScheme = '';
    mediaListeners = [];
    currentMatches = false;

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: currentMatches,
        media: query,
        addEventListener: (_event: string, fn: (e: MediaQueryListEvent) => void) => {
          mediaListeners.push(fn);
        },
        removeEventListener: (_event: string, fn: (e: MediaQueryListEvent) => void) => {
          mediaListeners = mediaListeners.filter((item) => item !== fn);
        },
      })),
    });
  });

  it('resolves system, light, and dark preferences correctly', () => {
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('applies data-theme and color-scheme to documentElement', () => {
    applyThemeToDocument('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');

    applyThemeToDocument('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('follows prefers-color-scheme when set to system and honors persisted overrides', async () => {
    currentMatches = true;
    const states: Array<{ preference: string; resolved: string }> = [];
    const cleanup = initTheme((state) => states.push(state));

    // Immediate system application before storage resolves
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // Wait for async storage read
    await Promise.resolve();
    await Promise.resolve();

    // System flips to light
    mediaListeners.forEach((fn) => fn({ matches: false } as MediaQueryListEvent));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // User saves explicit dark override
    await saveThemePreference('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // System change is ignored while explicit override is active
    mediaListeners.forEach((fn) => fn({ matches: false } as MediaQueryListEvent));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // Storage cleared back to system -> follows system (light)
    await chrome.storage.local.remove([THEME_STORAGE_KEY]);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    cleanup();
    expect(mediaListeners).toHaveLength(0);
  });
});
