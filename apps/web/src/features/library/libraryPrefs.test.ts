import { describe, expect, it } from "vitest";
import {
  DENSITY_STORAGE_KEY,
  readLibraryDensity,
  readLibrarySort,
  sortStorageKey,
  writeLibraryDensity,
  writeLibrarySort,
} from "./libraryPrefs";

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

describe("libraryPrefs", () => {
  it("persists density preference and defaults to comfortable", () => {
    const storage = new MemoryStorage();
    expect(readLibraryDensity(storage)).toBe("comfortable");
    writeLibraryDensity("compact", storage);
    expect(storage.getItem(DENSITY_STORAGE_KEY)).toBe("compact");
    expect(readLibraryDensity(storage)).toBe("compact");
    storage.setItem(DENSITY_STORAGE_KEY, "invalid");
    expect(readLibraryDensity(storage)).toBe("comfortable");
  });

  it("persists sort preference per user and ignores invalid values", () => {
    const storage = new MemoryStorage();
    expect(readLibrarySort(1, storage)).toBeNull();
    writeLibrarySort(1, "title", storage);
    expect(storage.getItem(sortStorageKey(1))).toBe("title");
    expect(readLibrarySort(1, storage)).toBe("title");
    expect(readLibrarySort(2, storage)).toBeNull();

    storage.setItem(sortStorageKey(1), "bogus-sort");
    expect(readLibrarySort(1, storage)).toBeNull();
    expect(readLibrarySort(null, storage)).toBeNull();
  });
});
