const stripTrailingSlash = (url: string) => url.replace(/\/+$/, '');

export const API_BASE = stripTrailingSlash(
  import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8000/api/v1'
);

export const WEB_URL = stripTrailingSlash(
  import.meta.env.VITE_WEB_URL || 'http://localhost:5173'
);

export const CONNECT_URL = `${WEB_URL}/connect-extension`;

/** Deterministic Chrome Extension ID derived from manifest.json "key". */
export const EXTENSION_ID = 'mmiklkblpnbgbfefbgdlojnmfmnbblip';

function parseOrigin(raw: string): string | null {
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return null;
  }
}

export function getAllowedWebOrigins(): string[] {
  const explicit = (import.meta.env.VITE_EXTERNALLY_CONNECTABLE_ORIGINS || '')
    .split(',')
    .map(parseOrigin)
    .filter((origin): origin is string => Boolean(origin));
  if (explicit.length > 0) {
    return Array.from(new Set(explicit));
  }

  try {
    const parsed = new URL(WEB_URL);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      const port = parsed.port ? `:${parsed.port}` : '';
      return [
        `${parsed.protocol}//localhost${port}`,
        `${parsed.protocol}//127.0.0.1${port}`,
      ];
    }
    return [parsed.origin];
  } catch {
    return ['http://localhost:5173', 'http://127.0.0.1:5173'];
  }
}

export function isAllowedWebOrigin(originOrUrl?: string | null): boolean {
  if (!originOrUrl) return false;
  const origin = parseOrigin(originOrUrl);
  if (!origin) return false;
  return getAllowedWebOrigins().includes(origin);
}
