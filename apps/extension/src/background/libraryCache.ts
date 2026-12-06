/**
 * Session-scoped cache for `GET /api/v1/library/index/` and `GET /api/v1/accounts/usage/`.
 *
 * - Stored in `chrome.storage.session` (TTL 60 s) so MV3 service worker restarts stay warm
 *   without persisting library snapshots to disk.
 * - Keyed by a full-token hash fingerprint so switching accounts never leaks cached data
 *   and raw bearer tokens are never copied into session cache entries.
 * - Coalesces concurrent in-flight requests synchronously before any `await`, and exposes
 *   explicit invalidation on save, disconnect, or token change.
 */
import { authApi, libraryApi, storage } from '../shared/api/client';
import type { LibraryIndex, UsageSummary } from '../shared/types/api';

export const CACHE_TTL_MS = 60_000;

export const SESSION_CACHE_KEYS = {
  LIBRARY_INDEX: 'pp_cache_library_index',
  USAGE: 'pp_cache_usage',
} as const;

interface CacheEnvelope<T> {
  data: T;
  fetchedAt: number;
  tokenKey: string;
}

let inFlightIndex: Promise<LibraryIndex> | null = null;
let inFlightUsage: Promise<UsageSummary> | null = null;
let cacheEpoch = 0;

// Fallback in-memory mirror when `chrome.storage.session` is unavailable (e.g. partial mocks)
const memoryFallback = new Map<string, CacheEnvelope<unknown>>();

/**
 * Dual-seed FNV-1a fingerprint over the full token string: depends on every character
 * (so shared `pp_ext_` prefixes never collide) without storing the raw token in cache entries.
 */
function tokenFingerprint(token: string | null): string {
  if (!token) return '';
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

async function readSessionEnvelope<T>(key: string): Promise<CacheEnvelope<T> | null> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      const result = await chrome.storage.session.get([key]);
      const entry = result[key] as CacheEnvelope<T> | undefined;
      return entry ?? null;
    }
  } catch {
    // Fall back to memory map
  }
  return (memoryFallback.get(key) as CacheEnvelope<T> | undefined) ?? null;
}

async function writeSessionEnvelope<T>(key: string, envelope: CacheEnvelope<T>): Promise<void> {
  memoryFallback.set(key, envelope as CacheEnvelope<unknown>);
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      await chrome.storage.session.set({ [key]: envelope });
    }
  } catch {
    // Ignore session storage quota/availability errors
  }
}

async function removeSessionKeys(keys: string[]): Promise<void> {
  for (const key of keys) {
    memoryFallback.delete(key);
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      await chrome.storage.session.remove(keys);
    }
  } catch {
    // Ignore errors
  }
}

function isFresh<T>(
  envelope: CacheEnvelope<T> | null,
  expectedTokenKey: string,
  now: number
): envelope is CacheEnvelope<T> {
  if (!envelope) return false;
  if (!expectedTokenKey || envelope.tokenKey !== expectedTokenKey) return false;
  return now - envelope.fetchedAt < CACHE_TTL_MS;
}

export async function peekCachedLibraryIndex(options?: {
  now?: number;
}): Promise<LibraryIndex | null> {
  const tokenKey = tokenFingerprint(await storage.getToken());
  if (!tokenKey) return null;
  const cached = await readSessionEnvelope<LibraryIndex>(SESSION_CACHE_KEYS.LIBRARY_INDEX);
  const now = options?.now ?? Date.now();
  return isFresh(cached, tokenKey, now) ? cached.data : null;
}

export function getCachedLibraryIndex(options?: {
  force?: boolean;
  now?: number;
}): Promise<LibraryIndex> {
  if (!options?.force && inFlightIndex) {
    return inFlightIndex;
  }

  const epochAtStart = cacheEpoch;
  const now = options?.now ?? Date.now();

  const request = (async () => {
    const tokenKey = tokenFingerprint(await storage.getToken());
    if (!options?.force) {
      const cached = await readSessionEnvelope<LibraryIndex>(SESSION_CACHE_KEYS.LIBRARY_INDEX);
      if (isFresh(cached, tokenKey, now)) {
        return cached.data;
      }
    }

    const data = await libraryApi.getLibraryIndex();
    const latestTokenKey = tokenFingerprint(await storage.getToken());
    if (epochAtStart === cacheEpoch && latestTokenKey && latestTokenKey === tokenKey) {
      await writeSessionEnvelope(SESSION_CACHE_KEYS.LIBRARY_INDEX, {
        data,
        fetchedAt: options?.now ?? Date.now(),
        tokenKey: latestTokenKey,
      });
    }
    return data;
  })();

  inFlightIndex = request;
  void request.finally(() => {
    if (inFlightIndex === request) {
      inFlightIndex = null;
    }
  });
  return request;
}

export function getCachedUsage(options?: {
  force?: boolean;
  now?: number;
}): Promise<UsageSummary> {
  if (!options?.force && inFlightUsage) {
    return inFlightUsage;
  }

  const epochAtStart = cacheEpoch;
  const now = options?.now ?? Date.now();

  const request = (async () => {
    const tokenKey = tokenFingerprint(await storage.getToken());
    if (!options?.force) {
      const cached = await readSessionEnvelope<UsageSummary>(SESSION_CACHE_KEYS.USAGE);
      if (isFresh(cached, tokenKey, now)) {
        return cached.data;
      }
    }

    const data = await authApi.getUsage();
    const latestTokenKey = tokenFingerprint(await storage.getToken());
    if (epochAtStart === cacheEpoch && latestTokenKey && latestTokenKey === tokenKey) {
      await writeSessionEnvelope(SESSION_CACHE_KEYS.USAGE, {
        data,
        fetchedAt: options?.now ?? Date.now(),
        tokenKey: latestTokenKey,
      });
    }
    return data;
  })();

  inFlightUsage = request;
  void request.finally(() => {
    if (inFlightUsage === request) {
      inFlightUsage = null;
    }
  });
  return request;
}

export async function invalidateLibraryIndex(): Promise<void> {
  cacheEpoch += 1;
  inFlightIndex = null;
  await removeSessionKeys([SESSION_CACHE_KEYS.LIBRARY_INDEX]);
}

export async function invalidateUsage(): Promise<void> {
  cacheEpoch += 1;
  inFlightUsage = null;
  await removeSessionKeys([SESSION_CACHE_KEYS.USAGE]);
}

export async function invalidateAllCaches(): Promise<void> {
  cacheEpoch += 1;
  inFlightIndex = null;
  inFlightUsage = null;
  await removeSessionKeys([SESSION_CACHE_KEYS.LIBRARY_INDEX, SESSION_CACHE_KEYS.USAGE]);
}
