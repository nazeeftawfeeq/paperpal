import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IndexDocument, IndexFolder, IndexWebClip, LibraryIndex } from "../../lib/api";
import {
  beginOptimisticDocPatch,
  clearLibraryCache,
  commitLibraryIndex,
  patchCachedLibraryClip,
  patchCachedLibraryDocument,
  patchCachedLibraryFolder,
  readCachedLibraryFetchedAt,
  readCachedLibraryIndex,
  readLibraryScroll,
  removeCachedLibraryItems,
  saveLibraryScroll,
  subscribeLibraryCache,
} from "./libraryCache";

function makeFolder(overrides: Partial<IndexFolder> & { id: number; name: string }): IndexFolder {
  return {
    parent: null,
    my_role: "owner",
    is_shared: false,
    owner_name: null,
    created_at: "2026-11-20T10:00:00Z",
    ...overrides,
  };
}

function makeDoc(overrides: Partial<IndexDocument> & { id: number; title: string }): IndexDocument {
  return {
    extracted_title: "",
    author: "",
    publication_year: null,
    journal: "",
    doi: "",
    folder: null,
    created_at: "2026-11-25T10:00:00Z",
    updated_at: "2026-11-25T10:01:00Z",
    my_role: "owner",
    is_shared: false,
    owner_name: null,
    processing_status: "completed",
    ai_skipped: false,
    processing_error: "",
    page_count: 10,
    size_bytes: 1024,
    last_read_at: null,
    last_read_page: null,
    annotation_count: 0,
    has_note: false,
    ...overrides,
  };
}

function makeClip(overrides: Partial<IndexWebClip> & { id: number; title: string }): IndexWebClip {
  return {
    url: `https://example.com/${overrides.id}`,
    domain: "example.com",
    site_name: "Example",
    author: "",
    published_date: "",
    excerpt: "",
    reading_time_minutes: 4,
    folder: null,
    created_at: "2026-11-26T10:00:00Z",
    my_role: "owner",
    is_shared: false,
    owner_name: null,
    processing_status: "completed",
    has_embeddings: true,
    ...overrides,
  };
}

function makeIndex(
  folders: IndexFolder[],
  documents: IndexDocument[],
  web_clips: IndexWebClip[] = [],
): LibraryIndex {
  return { generated_at: "2026-12-04T12:00:00Z", folders, documents, web_clips };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T12:00:00.000Z"));
  clearLibraryCache();
});

afterEach(() => {
  clearLibraryCache();
  vi.useRealTimers();
});

describe("libraryCache: userId isolation & basic commits", () => {
  it("returns null on cold cache, hits on same userId, misses on different/null userId, and clears cleanly", () => {
    expect(readCachedLibraryIndex(1)).toBeNull();
    expect(readCachedLibraryIndex(null)).toBeNull();
    expect(readCachedLibraryIndex(undefined)).toBeNull();
    expect(readCachedLibraryFetchedAt(1)).toBe(0);

    const serverData = makeIndex(
      [makeFolder({ id: 10, name: "ML" })],
      [makeDoc({ id: 1, title: "Paper A", last_read_page: 2 })],
    );
    const t0 = Date.now();
    const committed = commitLibraryIndex(1, serverData, t0);

    expect(committed).toEqual(serverData);
    expect(readCachedLibraryIndex(1)).toBe(committed);
    expect(readCachedLibraryFetchedAt(1)).toBe(t0);

    // Different user or null must miss.
    expect(readCachedLibraryIndex(2)).toBeNull();
    expect(readCachedLibraryFetchedAt(2)).toBe(0);
    expect(readCachedLibraryIndex(null)).toBeNull();

    // Clear resets everything.
    clearLibraryCache();
    expect(readCachedLibraryIndex(1)).toBeNull();
    expect(readCachedLibraryFetchedAt(1)).toBe(0);
  });

  it("isolates overlays per userId so one user's in-flight write never leaks to another user", () => {
    beginOptimisticDocPatch(1, 1, { last_read_page: 7 });

    const user2Data = makeIndex([], [makeDoc({ id: 1, title: "Shared", last_read_page: 2 })]);
    const committed = commitLibraryIndex(2, user2Data, Date.now());
    expect(committed.documents[0].last_read_page).toBe(2);
  });
});

describe("libraryCache: optimistic overlays & race conditions", () => {
  it("protects an in-flight overlay when GET starts before PUT settles", () => {
    const initial = makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 1 })]);
    commitLibraryIndex(1, initial, Date.now());

    const fetchStartedAt = Date.now();
    vi.advanceTimersByTime(10);

    // PUT starts in parallel with GET.
    const op = beginOptimisticDocPatch(1, 1, {
      last_read_page: 4,
      last_read_at: "2026-12-04T12:00:00.010Z",
    });
    expect(readCachedLibraryIndex(1)?.documents[0].last_read_page).toBe(4);

    // Stale GET resolves while PUT is still in-flight.
    vi.advanceTimersByTime(50);
    const staleServer = makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 1 })]);
    const merged = commitLibraryIndex(1, staleServer, fetchStartedAt);
    expect(merged.documents[0].last_read_page).toBe(4);
    expect(merged.documents[0].last_read_at).toBe("2026-12-04T12:00:00.010Z");

    // PUT settles with server timestamp.
    op.settle({ last_read_page: 4, last_read_at: "2026-12-04T12:00:00.080Z" });
    expect(readCachedLibraryIndex(1)?.documents[0].last_read_at).toBe("2026-12-04T12:00:00.080Z");
  });

  it("protects an overlay that settled at or after fetchStartedAt, and prunes once settled strictly before fetchStartedAt", () => {
    const initial = makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 1 })]);
    commitLibraryIndex(1, initial, Date.now());

    const fetch1StartedAt = Date.now(); // t = 0
    const op = beginOptimisticDocPatch(1, 1, { last_read_page: 3 });

    // Settles at t = 0 (equal to fetch1StartedAt) -> still protects fetch1.
    op.settle({ last_read_page: 3 });
    const stale1 = makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 1 })]);
    expect(commitLibraryIndex(1, stale1, fetch1StartedAt).documents[0].last_read_page).toBe(3);

    // Also protects a fetch that started earlier than settle time.
    const op2 = beginOptimisticDocPatch(1, 1, { last_read_page: 5 });
    const fetch2StartedAt = Date.now(); // t = 0
    vi.advanceTimersByTime(25); // t = 25
    op2.settle({ last_read_page: 5 });
    const stale2 = makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 2 })]);
    expect(commitLibraryIndex(1, stale2, fetch2StartedAt).documents[0].last_read_page).toBe(5);

    // A later GET starting strictly after settle time (t = 26 > 25) prunes the settled overlay
    // and trusts server truth (e.g. another device moved to page 8).
    vi.advanceTimersByTime(1); // t = 26
    const fetch3StartedAt = Date.now();
    const freshServer = makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 8 })]);
    expect(commitLibraryIndex(1, freshServer, fetch3StartedAt).documents[0].last_read_page).toBe(8);
  });

  it("works on cold bookmark return (overlay registered before any cached index exists)", () => {
    const fetchStartedAt = Date.now();
    const op = beginOptimisticDocPatch(1, 5, {
      last_read_page: 3,
      last_read_at: "2026-12-04T12:00:00.000Z",
    });

    // Cache is still cold until GET resolves.
    expect(readCachedLibraryIndex(1)).toBeNull();

    const serverData = makeIndex([], [makeDoc({ id: 5, title: "Bookmark", last_read_page: 1 })]);
    const merged = commitLibraryIndex(1, serverData, fetchStartedAt);
    expect(merged.documents[0].last_read_page).toBe(3);

    op.settle({ last_read_page: 3, last_read_at: "2026-12-04T12:00:01.000Z" });
    expect(readCachedLibraryIndex(1)?.documents[0].last_read_at).toBe("2026-12-04T12:00:01.000Z");
  });

  it("settles concurrent overlays on different fields of the same document independently", () => {
    commitLibraryIndex(
      1,
      makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 1, has_note: false })]),
      Date.now(),
    );

    const readingOp = beginOptimisticDocPatch(1, 1, {
      last_read_page: 4,
      last_read_at: "2026-12-04T12:00:00.000Z",
    });
    const noteOp = beginOptimisticDocPatch(1, 1, { has_note: true });

    // Reading save settles at t = 10; note save stays in-flight.
    vi.advanceTimersByTime(10);
    readingOp.settle({ last_read_page: 4, last_read_at: "2026-12-04T12:00:00.010Z" });

    // A GET starts at t = 20 (strictly after readingOp settled, while noteOp is still in-flight).
    vi.advanceTimersByTime(10);
    const fetchStartedAt = Date.now();
    const serverData = makeIndex(
      [],
      [
        makeDoc({
          id: 1,
          title: "Paper",
          last_read_page: 4,
          last_read_at: "2026-12-04T12:00:00.010Z",
          has_note: false,
        }),
      ],
    );
    const merged = commitLibraryIndex(1, serverData, fetchStartedAt);
    expect(merged.documents[0].last_read_page).toBe(4);
    expect(merged.documents[0].has_note).toBe(true);

    // If noteOp fails, only has_note rolls back; reading state stays intact.
    noteOp.rollback();
    expect(readCachedLibraryIndex(1)?.documents[0].has_note).toBe(false);
    expect(readCachedLibraryIndex(1)?.documents[0].last_read_page).toBe(4);
  });

  it("prevents an older superseded PUT from overwriting or rolling back a newer PUT on the same field", () => {
    commitLibraryIndex(
      1,
      makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 1 })]),
      Date.now(),
    );

    const save1 = beginOptimisticDocPatch(1, 1, { last_read_page: 2 });
    const save2 = beginOptimisticDocPatch(1, 1, { last_read_page: 3 });

    expect(readCachedLibraryIndex(1)?.documents[0].last_read_page).toBe(3);

    // Older save #1 settles late with page 2 -> must NOT downgrade page 3.
    save1.settle({ last_read_page: 2 });
    expect(readCachedLibraryIndex(1)?.documents[0].last_read_page).toBe(3);

    // Same if another older save fails after being superseded -> must NOT roll back save #3.
    const save3 = beginOptimisticDocPatch(1, 1, { last_read_page: 4 });
    save2.rollback();
    expect(readCachedLibraryIndex(1)?.documents[0].last_read_page).toBe(4);

    // Stale GET still sees save3's page 4.
    const merged = commitLibraryIndex(
      1,
      makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 1 })]),
      Date.now(),
    );
    expect(merged.documents[0].last_read_page).toBe(4);

    save3.settle({ last_read_page: 4 });
  });

  it("rolls back cleanly on PUT failure both before and after a concurrent GET", () => {
    commitLibraryIndex(
      1,
      makeIndex([], [makeDoc({ id: 1, title: "Paper", has_note: false, last_read_page: 2 })]),
      Date.now(),
    );

    // Case 1: Rollback before any new GET.
    const op1 = beginOptimisticDocPatch(1, 1, { has_note: true });
    expect(readCachedLibraryIndex(1)?.documents[0].has_note).toBe(true);
    op1.rollback();
    expect(readCachedLibraryIndex(1)?.documents[0].has_note).toBe(false);
    // Repeated rollback / settle calls are safe no-ops.
    op1.rollback();
    op1.settle({ has_note: true });
    expect(readCachedLibraryIndex(1)?.documents[0].has_note).toBe(false);

    // Case 2: GET resolves while PUT is in-flight, then PUT fails and rolls back to server truth.
    const fetchStartedAt = Date.now();
    const op2 = beginOptimisticDocPatch(1, 1, { last_read_page: 6 });
    commitLibraryIndex(
      1,
      makeIndex([], [makeDoc({ id: 1, title: "Paper", has_note: false, last_read_page: 2 })]),
      fetchStartedAt,
    );
    expect(readCachedLibraryIndex(1)?.documents[0].last_read_page).toBe(6);

    op2.rollback();
    expect(readCachedLibraryIndex(1)?.documents[0].last_read_page).toBe(2);
  });

  it("never resurrects documents deleted or unshared on the server", () => {
    commitLibraryIndex(
      1,
      makeIndex(
        [],
        [makeDoc({ id: 1, title: "Kept" }), makeDoc({ id: 2, title: "Deleted" })],
      ),
      Date.now(),
    );

    beginOptimisticDocPatch(1, 2, { last_read_page: 5, has_note: true });

    const serverWithoutDoc2 = makeIndex([], [makeDoc({ id: 1, title: "Kept" })]);
    const merged = commitLibraryIndex(1, serverWithoutDoc2, Date.now());
    expect(merged.documents.map((d) => d.id)).toEqual([1]);
  });
});

describe("libraryCache: local patchers & subscriber notifications", () => {
  it("immutably patches docs/folders, removes items, notifies subscribers, and skips no-op writes", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLibraryCache(listener);

    const initial = makeIndex(
      [makeFolder({ id: 10, name: "Old Name" }), makeFolder({ id: 11, name: "Remove Me" })],
      [
        makeDoc({ id: 1, title: "Paper 1", annotation_count: 0 }),
        makeDoc({ id: 2, title: "Paper 2" }),
      ],
    );
    commitLibraryIndex(1, initial, Date.now());
    expect(listener).toHaveBeenCalledTimes(1);

    // Patch document.
    const beforeDocPatch = readCachedLibraryIndex(1)!;
    patchCachedLibraryDocument(1, 1, { annotation_count: 3, extracted_title: "Renamed" });
    const afterDocPatch = readCachedLibraryIndex(1)!;
    expect(afterDocPatch).not.toBe(beforeDocPatch);
    expect(beforeDocPatch.documents[0].annotation_count).toBe(0);
    expect(afterDocPatch.documents[0].annotation_count).toBe(3);
    expect(afterDocPatch.documents[0].extracted_title).toBe("Renamed");
    expect(listener).toHaveBeenCalledTimes(2);

    // Identical no-op patch must not notify or reallocate.
    patchCachedLibraryDocument(1, 1, { annotation_count: 3 });
    expect(readCachedLibraryIndex(1)).toBe(afterDocPatch);
    expect(listener).toHaveBeenCalledTimes(2);

    // Wrong userId or unknown docId must be a no-op.
    patchCachedLibraryDocument(2, 1, { annotation_count: 99 });
    patchCachedLibraryDocument(1, 999, { annotation_count: 99 });
    expect(listener).toHaveBeenCalledTimes(2);

    // Patch folder.
    patchCachedLibraryFolder(1, 10, { name: "New Name" });
    expect(readCachedLibraryIndex(1)?.folders[0].name).toBe("New Name");
    expect(listener).toHaveBeenCalledTimes(3);

    // Remove items locally.
    removeCachedLibraryItems(1, { docIds: [2], folderIds: [11] });
    expect(readCachedLibraryIndex(1)?.documents.map((d) => d.id)).toEqual([1]);
    expect(readCachedLibraryIndex(1)?.folders.map((f) => f.id)).toEqual([10]);
    expect(listener).toHaveBeenCalledTimes(4);

    // Unsubscribe stops notifications.
    unsubscribe();
    patchCachedLibraryDocument(1, 1, { annotation_count: 4 });
    expect(listener).toHaveBeenCalledTimes(4);
    expect(readCachedLibraryIndex(1)?.documents[0].annotation_count).toBe(4);
  });

  it("patches and removes cached articles (web_clips) cleanly", () => {
    const listener = vi.fn();
    const unsub = subscribeLibraryCache(listener);
    commitLibraryIndex(
      1,
      makeIndex(
        [makeFolder({ id: 10, name: "ML" })],
        [],
        [makeClip({ id: 50, title: "Old Title" }), makeClip({ id: 51, title: "Delete Me" })],
      ),
      Date.now(),
    );
    expect(listener).toHaveBeenCalledTimes(1);

    patchCachedLibraryClip(1, 50, { title: "New Title", folder: 10 });
    expect(readCachedLibraryIndex(1)?.web_clips?.[0].title).toBe("New Title");
    expect(readCachedLibraryIndex(1)?.web_clips?.[0].folder).toBe(10);
    expect(listener).toHaveBeenCalledTimes(2);

    // No-op patch skips notify.
    patchCachedLibraryClip(1, 50, { title: "New Title" });
    expect(listener).toHaveBeenCalledTimes(2);

    removeCachedLibraryItems(1, { clipIds: [51] });
    expect(readCachedLibraryIndex(1)?.web_clips?.map((c) => c.id)).toEqual([50]);
    expect(listener).toHaveBeenCalledTimes(3);

    unsub();
  });

  it("notifies subscribers on optimistic patch, confirmed refinement, and rollback", () => {
    commitLibraryIndex(
      1,
      makeIndex([], [makeDoc({ id: 1, title: "Paper", last_read_page: 1, last_read_at: null })]),
      Date.now(),
    );

    const listener = vi.fn();
    const unsub = subscribeLibraryCache(listener);

    const op = beginOptimisticDocPatch(1, 1, {
      last_read_page: 3,
      last_read_at: "2026-12-04T12:00:00.000Z",
    });
    expect(listener).toHaveBeenCalledTimes(1);

    // Settling with refined server timestamp notifies once.
    op.settle({ last_read_page: 3, last_read_at: "2026-12-04T12:00:00.250Z" });
    expect(listener).toHaveBeenCalledTimes(2);

    // Rollback of a failing overlay notifies once.
    const failing = beginOptimisticDocPatch(1, 1, { has_note: true });
    expect(listener).toHaveBeenCalledTimes(3);
    failing.rollback();
    expect(listener).toHaveBeenCalledTimes(4);

    unsub();
  });
});

describe("libraryCache: scroll positions (userId-scoped LRU)", () => {
  it("saves, reads, isolates by userId, evicts LRU past 20 entries, and clears", () => {
    expect(readLibraryScroll(1, "/library")).toBeNull();
    expect(readLibraryScroll(null, "/library")).toBeNull();

    saveLibraryScroll(1, "/library", 420);
    expect(readLibraryScroll(1, "/library")).toBe(420);
    expect(readLibraryScroll(2, "/library")).toBeNull();

    // Negative values clamp to 0; NaN is ignored.
    saveLibraryScroll(1, "/library/recent", -15);
    expect(readLibraryScroll(1, "/library/recent")).toBe(0);
    saveLibraryScroll(1, "/library/recent", Number.NaN);
    expect(readLibraryScroll(1, "/library/recent")).toBe(0);

    // Fill past 20 entries and verify LRU eviction.
    clearLibraryCache();
    for (let i = 0; i < 20; i++) {
      saveLibraryScroll(1, `/library/f/${i}`, i * 10);
    }
    // Touch entry 0 so entry 1 becomes least recently used.
    expect(readLibraryScroll(1, "/library/f/0")).toBe(0);

    // Adding entry 20 evicts entry 1, keeping entry 0.
    saveLibraryScroll(1, "/library/f/20", 200);
    expect(readLibraryScroll(1, "/library/f/1")).toBeNull();
    expect(readLibraryScroll(1, "/library/f/0")).toBe(0);
    expect(readLibraryScroll(1, "/library/f/20")).toBe(200);

    // Clear wipes all scroll entries.
    clearLibraryCache();
    expect(readLibraryScroll(1, "/library/f/0")).toBeNull();
    expect(readLibraryScroll(1, "/library/f/20")).toBeNull();
  });
});
