import { VALID_LIBRARY_SORTS, type LibrarySort } from "./libraryIndex";
import type { LibraryDensity } from "./types";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const DENSITY_STORAGE_KEY = "pp.library.density";
export const sortStorageKey = (userId: number) => `pp.library.sort.${userId}`;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readLibraryDensity(storage: StorageLike | null = defaultStorage()): LibraryDensity {
  if (!storage) return "comfortable";
  try {
    const raw = storage.getItem(DENSITY_STORAGE_KEY);
    return raw === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

export function writeLibraryDensity(
  density: LibraryDensity,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(DENSITY_STORAGE_KEY, density);
  } catch {
    /* ignore quota/private-mode errors */
  }
}

export function readLibrarySort(
  userId: number | null | undefined,
  storage: StorageLike | null = defaultStorage(),
): LibrarySort | null {
  if (!storage || userId == null) return null;
  try {
    const raw = storage.getItem(sortStorageKey(userId));
    if (raw && (VALID_LIBRARY_SORTS as readonly string[]).includes(raw)) {
      return raw as LibrarySort;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeLibrarySort(
  userId: number | null | undefined,
  sort: LibrarySort,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage || userId == null) return;
  try {
    storage.setItem(sortStorageKey(userId), sort);
  } catch {
    /* ignore quota/private-mode errors */
  }
}
