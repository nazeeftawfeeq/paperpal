import { describe, expect, it } from "vitest";
import type { IndexDocument, IndexFolder, IndexWebClip, LibraryIndex } from "../../lib/api";
import {
  buildFolderTrees,
  findHighlightRanges,
  folderAncestors,
  folderPathLabel,
  isClipNeedsAttention,
  isInProgressReading,
  isNeedsAttention,
  isStuckProcessing,
  libraryRouteLabel,
  libraryRoutePath,
  parseLibraryRoute,
  parseLibrarySort,
  searchIndex,
  selectContinueReading,
  selectViewItems,
  sortContentRows,
  sortRows,
  STUCK_PROCESSING_MS,
} from "./libraryIndex";

const NOW = Date.parse("2026-11-30T18:00:00Z");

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

function makeIndex(folders: IndexFolder[], documents: IndexDocument[]): LibraryIndex {
  return { generated_at: "2026-11-30T18:00:00Z", folders, documents };
}

describe("buildFolderTrees, folderAncestors & folderPathLabel", () => {
  it("builds separate owned and shared trees, counts docs, and resolves descendants & ancestors", () => {
    const folders = [
      makeFolder({ id: 2, name: "Zeta" }),
      makeFolder({ id: 1, name: "Alpha" }),
      makeFolder({ id: 3, name: "Child B", parent: 1 }),
      makeFolder({ id: 4, name: "Child A", parent: 1 }),
      makeFolder({ id: 5, name: "Grandchild", parent: 4 }),
      makeFolder({ id: 10, name: "Shared Lab", my_role: "commenter", is_shared: true, owner_name: "Alice" }),
      makeFolder({ id: 11, name: "Sub Lab", parent: 10, my_role: "commenter", is_shared: true, owner_name: "Alice" }),
    ];
    const docs = [
      makeDoc({ id: 100, title: "Root Doc", folder: null }),
      makeDoc({ id: 101, title: "Alpha Doc", folder: 1 }),
      makeDoc({ id: 102, title: "Grandchild Doc", folder: 5 }),
      makeDoc({ id: 103, title: "Shared Doc", folder: 11, my_role: "commenter", is_shared: true }),
    ];

    const trees = buildFolderTrees(folders, docs);
    expect(trees.ownedRoots.map((n) => n.folder.name)).toEqual(["Alpha", "Zeta"]);
    expect(trees.ownedRoots[0].children.map((n) => n.folder.name)).toEqual(["Child A", "Child B"]);
    expect(trees.ownedRoots[0].directDocCount).toBe(1);
    expect(trees.ownedRoots[0].totalDocCount).toBe(2);
    expect(trees.sharedRoots.map((n) => n.folder.name)).toEqual(["Shared Lab"]);
    expect(trees.sharedRoots[0].totalDocCount).toBe(1);
    expect(trees.ownedDocCount).toBe(3);
    expect(trees.sharedDocCount).toBe(1);

    expect(Array.from(trees.descendantFolderIds(1)).sort((a, b) => a - b)).toEqual([1, 3, 4, 5]);
    expect(trees.descendantFolderIds(999).size).toBe(0);

    expect(folderAncestors(5, trees.byId).map((f) => f.name)).toEqual(["Alpha", "Child A", "Grandchild"]);
    expect(folderPathLabel(5, trees.byId)).toBe("Alpha / Child A / Grandchild");
    expect(folderPathLabel(null, trees.byId, "My Library")).toBe("My Library");
  });

  it("handles cyclic parent links defensively without infinite recursion", () => {
    const f1 = makeFolder({ id: 1, name: "A", parent: 2 });
    const f2 = makeFolder({ id: 2, name: "B", parent: 1 });
    const byId = new Map([
      [1, f1],
      [2, f2],
    ]);
    expect(folderAncestors(1, byId).map((f) => f.id)).toEqual([2, 1]);
  });
});

describe("status & reading predicates", () => {
  it("flags stuck non-terminal processing after 15 minutes", () => {
    const recent = makeDoc({
      id: 1,
      title: "Fresh",
      processing_status: "ocr",
      updated_at: new Date(NOW - 5 * 60_000).toISOString(),
    });
    const stuck = makeDoc({
      id: 2,
      title: "Stuck",
      processing_status: "extracting",
      updated_at: new Date(NOW - STUCK_PROCESSING_MS - 1000).toISOString(),
    });
    const doneOld = makeDoc({
      id: 3,
      title: "Done",
      processing_status: "completed",
      updated_at: new Date(NOW - 60 * 60_000).toISOString(),
    });

    expect(isStuckProcessing(recent, NOW)).toBe(false);
    expect(isStuckProcessing(stuck, NOW)).toBe(true);
    expect(isStuckProcessing(doneOld, NOW)).toBe(false);
  });

  it("identifies Needs Attention papers (owned failed, ai_skipped, or stuck)", () => {
    const failed = makeDoc({ id: 1, title: "F", processing_status: "failed" });
    const aiSkipped = makeDoc({ id: 2, title: "S", processing_status: "completed", ai_skipped: true });
    const stuck = makeDoc({
      id: 3,
      title: "Stuck",
      processing_status: "pending",
      updated_at: new Date(NOW - STUCK_PROCESSING_MS - 5000).toISOString(),
    });
    const sharedSkipped = makeDoc({
      id: 4,
      title: "Shared",
      my_role: "viewer",
      processing_status: "completed",
      ai_skipped: true,
    });
    const healthy = makeDoc({ id: 5, title: "OK", processing_status: "completed" });

    expect(isNeedsAttention(failed, NOW)).toBe(true);
    expect(isNeedsAttention(aiSkipped, NOW)).toBe(true);
    expect(isNeedsAttention(stuck, NOW)).toBe(true);
    expect(isNeedsAttention(sharedSkipped, NOW)).toBe(false);
    expect(isNeedsAttention(healthy, NOW)).toBe(false);
  });

  it("identifies in-progress reading papers and excludes page-1 peeks and completed-to-last-page", () => {
    expect(isInProgressReading(makeDoc({ id: 1, title: "Unread" }))).toBe(false);
    expect(
      isInProgressReading(
        makeDoc({ id: 5, title: "Page1Peek", page_count: 10, last_read_at: "2026-11-30T10:00:00Z", last_read_page: 1 }),
      ),
    ).toBe(false);
    expect(
      isInProgressReading(
        makeDoc({ id: 2, title: "Midway", page_count: 10, last_read_at: "2026-11-30T10:00:00Z", last_read_page: 4 }),
      ),
    ).toBe(true);
    expect(
      isInProgressReading(
        makeDoc({ id: 3, title: "Finished", page_count: 10, last_read_at: "2026-11-30T10:00:00Z", last_read_page: 10 }),
      ),
    ).toBe(false);
    // Unknown page_count (0) still counts as in-progress if read
    expect(
      isInProgressReading(
        makeDoc({ id: 4, title: "ZeroPages", page_count: 0, last_read_at: "2026-11-30T10:00:00Z", last_read_page: 1 }),
      ),
    ).toBe(true);
  });
});

describe("selectViewItems & selectContinueReading", () => {
  const fOwned = makeFolder({ id: 1, name: "ML" });
  const fSub = makeFolder({ id: 2, name: "LLMs", parent: 1 });
  const fShared = makeFolder({ id: 3, name: "Shared Root", my_role: "commenter", is_shared: true });

  const dRoot = makeDoc({
    id: 10,
    title: "Root Paper",
    created_at: "2026-11-29T10:00:00Z",
    last_read_at: "2026-11-30T12:00:00Z",
    last_read_page: 3,
    page_count: 12,
  });
  const dSub = makeDoc({
    id: 11,
    title: "Sub Paper",
    folder: 2,
    created_at: "2026-10-01T10:00:00Z", // > 30 days old
    last_read_at: "2026-11-30T15:00:00Z",
    last_read_page: 2,
    page_count: 20,
  });
  const dSharedRoot = makeDoc({
    id: 12,
    title: "Nested Shared Root",
    folder: null,
    my_role: "viewer",
    is_shared: true,
    created_at: "2026-11-28T10:00:00Z",
  });
  const dFailed = makeDoc({
    id: 13,
    title: "Broken",
    folder: 1,
    processing_status: "failed",
    created_at: "2026-11-30T08:00:00Z",
  });

  const index = makeIndex([fOwned, fSub, fShared], [dRoot, dSub, dSharedRoot, dFailed]);

  it("selects root library with and without subfolders", () => {
    const root = selectViewItems(index, { kind: "library" }, { nowMs: NOW });
    expect(root.folders.map((f) => f.id)).toEqual([1]);
    expect(root.documents.map((d) => d.id)).toEqual([10]);

    const flat = selectViewItems(index, { kind: "library" }, { includeSubfolders: true, nowMs: NOW });
    expect(flat.folders).toEqual([]);
    expect(flat.documents.map((d) => d.id).sort((a, b) => a - b)).toEqual([10, 11, 13]);
  });

  it("selects folder items with and without subfolders", () => {
    const direct = selectViewItems(index, { kind: "folder", folderId: 1 }, { nowMs: NOW });
    expect(direct.folders.map((f) => f.id)).toEqual([2]);
    expect(direct.documents.map((d) => d.id)).toEqual([13]);

    const deep = selectViewItems(index, { kind: "folder", folderId: 1 }, { includeSubfolders: true, nowMs: NOW });
    expect(deep.folders).toEqual([]);
    expect(deep.documents.map((d) => d.id).sort((a, b) => a - b)).toEqual([11, 13]);
  });

  it("selects shared root, recent (30d window), reading, and attention smart views", () => {
    const shared = selectViewItems(index, { kind: "shared" }, { nowMs: NOW });
    expect(shared.folders.map((f) => f.id)).toEqual([3]);
    expect(shared.documents.map((d) => d.id)).toEqual([12]);

    const recent = selectViewItems(index, { kind: "recent" }, { nowMs: NOW });
    expect(recent.documents.map((d) => d.id)).toEqual([13, 10, 12]); // excludes dSub (>30d)

    const reading = selectViewItems(index, { kind: "reading" }, { nowMs: NOW });
    expect(reading.documents.map((d) => d.id)).toEqual([11, 10]); // most recently read first

    const strip = selectContinueReading(index, 1);
    expect(strip.items.map((d) => d.id)).toEqual([11]);
    expect(strip.total).toBe(2);

    // Multi-page papers still on page 1 stay out of both the strip and Continue reading view
    const peekedOnly = makeIndex([], [
      makeDoc({
        id: 20,
        title: "Just Peeked",
        page_count: 10,
        last_read_at: "2026-11-30T16:00:00Z",
        last_read_page: 1,
      }),
    ]);
    expect(selectContinueReading(peekedOnly).items).toEqual([]);
    expect(selectViewItems(peekedOnly, { kind: "reading" }, { nowMs: NOW }).documents).toEqual([]);

    const attention = selectViewItems(index, { kind: "attention" }, { nowMs: NOW });
    expect(attention.documents.map((d) => d.id)).toEqual([13]);
  });
});

describe("sortRows & parseLibrarySort", () => {
  const folders = [
    makeFolder({ id: 1, name: "Beta", created_at: "2026-11-01T00:00:00Z" }),
    makeFolder({ id: 2, name: "Alpha", created_at: "2026-11-10T00:00:00Z" }),
  ];
  const docs = [
    makeDoc({ id: 1, title: "c.pdf", extracted_title: "Zebra", author: "", publication_year: null, created_at: "2026-11-01T00:00:00Z" }),
    makeDoc({ id: 2, title: "a.pdf", extracted_title: "Alpha", author: "Smith", publication_year: 2020, created_at: "2026-11-05T00:00:00Z" }),
    makeDoc({ id: 3, title: "b.pdf", extracted_title: "Beta", author: "Adams", publication_year: 2024, created_at: "2026-11-03T00:00:00Z" }),
  ];

  it("parses valid sorts and falls back cleanly", () => {
    expect(parseLibrarySort("-read")).toBe("-read");
    expect(parseLibrarySort("bogus", "-added")).toBe("-added");
    expect(parseLibrarySort(null, "title")).toBe("title");
  });

  it("keeps missing authors/years last regardless of sort direction", () => {
    expect(sortRows(folders, docs, "author").documents.map((d) => d.id)).toEqual([3, 2, 1]);
    expect(sortRows(folders, docs, "-author").documents.map((d) => d.id)).toEqual([2, 3, 1]);
    expect(sortRows(folders, docs, "year").documents.map((d) => d.id)).toEqual([2, 3, 1]);
    expect(sortRows(folders, docs, "-year").documents.map((d) => d.id)).toEqual([3, 2, 1]);
  });

  it("sorts folders by date on added/-added and by name otherwise", () => {
    expect(sortRows(folders, docs, "-added").folders.map((f) => f.name)).toEqual(["Alpha", "Beta"]);
    expect(sortRows(folders, docs, "added").folders.map((f) => f.name)).toEqual(["Beta", "Alpha"]);
    expect(sortRows(folders, docs, "title").folders.map((f) => f.name)).toEqual(["Alpha", "Beta"]);
    expect(sortRows(folders, docs, "-title").folders.map((f) => f.name)).toEqual(["Beta", "Alpha"]);
  });
});

describe("searchIndex & findHighlightRanges", () => {
  const f1 = makeFolder({ id: 1, name: "Quantum Mechanics" });
  const f2 = makeFolder({ id: 2, name: "Schrödinger Notes", parent: 1 });
  const f3 = makeFolder({ id: 3, name: "Biology" });

  const dPrefix = makeDoc({
    id: 1,
    title: "p1.pdf",
    extracted_title: "Attention Is All You Need",
    author: "Vaswani et al.",
    publication_year: 2017,
    journal: "NeurIPS",
    created_at: "2026-11-01T00:00:00Z",
  });
  const dWordPrefix = makeDoc({
    id: 2,
    title: "p2.pdf",
    extracted_title: "Sparse Attention Mechanisms for Vision",
    author: "Müller & Gómez",
    publication_year: 2023,
    folder: 1,
    created_at: "2026-11-10T00:00:00Z",
  });
  const dMetadata = makeDoc({
    id: 3,
    title: "p3.pdf",
    extracted_title: "Scaling Laws for Neural Models",
    author: "Attention Lab",
    journal: "ICML",
    doi: "10.1000/attention-2024",
    folder: 2,
    created_at: "2026-11-20T00:00:00Z",
  });
  const dOutside = makeDoc({
    id: 4,
    title: "bio.pdf",
    extracted_title: "Attention in Zebrafish",
    folder: 3,
    created_at: "2026-11-25T00:00:00Z",
  });

  const index = makeIndex([f1, f2, f3], [dPrefix, dWordPrefix, dMetadata, dOutside]);

  it("ranks title-prefix -> title-word-prefix -> metadata match with -added tie-break", () => {
    const res = searchIndex(index, "attention");
    expect(res.documents.map((m) => m.doc.id)).toEqual([
      4, // title-prefix ("Attention in Zebrafish"), newer than dPrefix
      1, // title-prefix ("Attention Is All You Need")
      2, // title-word-prefix ("Sparse Attention...")
      3, // metadata match ("Attention Lab")
    ]);
    expect(res.documents[0].rank).toBe(0);
    expect(res.documents[2].rank).toBe(1);
    expect(res.documents[3].rank).toBe(3);
  });

  it("supports NFD accent folding and multi-word AND across fields", () => {
    const res = searchIndex(index, "muller 2023");
    expect(res.documents.map((m) => m.doc.id)).toEqual([2]);
    const match = res.documents[0];
    expect(match.authorRanges).toEqual([[0, 6]]);
    expect(dWordPrefix.author.slice(match.authorRanges[0][0], match.authorRanges[0][1])).toBe("Müller");

    const folderRes = searchIndex(index, "schrodinger");
    expect(folderRes.folders.map((m) => m.folder.id)).toEqual([2]);
    expect(f2.name.slice(folderRes.folders[0].nameRanges[0][0], folderRes.folders[0].nameRanges[0][1])).toBe(
      "Schrödinger",
    );
  });

  it("computes accurate highlight ranges even on decomposed NFD input strings", () => {
    const nfd = "Re\u0301sume\u0301 Guide";
    const ranges = findHighlightRanges(nfd, ["resume"]);
    expect(ranges).toEqual([[0, 8]]);
    expect(nfd.slice(ranges[0][0], ranges[0][1])).toBe("Re\u0301sume\u0301");
  });

  it("scopes both folders and documents to a folder subtree", () => {
    const trees = buildFolderTrees(index.folders, index.documents);
    const scope = trees.descendantFolderIds(1); // {1, 2}

    const res = searchIndex(index, "attention", scope);
    expect(res.documents.map((m) => m.doc.id)).toEqual([2, 3]); // excludes dPrefix (root) and dOutside (folder 3)

    // Scope excludes folder 1 itself, includes child folder 2
    const folderScoped = searchIndex(index, "quantum", scope);
    expect(folderScoped.folders).toEqual([]);
    const childScoped = searchIndex(index, "schrodinger", scope);
    expect(childScoped.folders.map((m) => m.folder.id)).toEqual([2]);
  });
});

describe("parseLibraryRoute, libraryRoutePath & libraryRouteLabel", () => {
  it("parses canonical library routes and round-trips paths", () => {
    expect(parseLibraryRoute("/library")).toEqual({ kind: "library" });
    expect(parseLibraryRoute("/library/")).toEqual({ kind: "library" });
    expect(parseLibraryRoute("/library/f/42", "42")).toEqual({ kind: "folder", folderId: 42 });
    expect(parseLibraryRoute("/library/f/7")).toEqual({ kind: "folder", folderId: 7 });
    expect(parseLibraryRoute("/library/shared")).toEqual({ kind: "shared" });
    expect(parseLibraryRoute("/library/recent")).toEqual({ kind: "recent" });
    expect(parseLibraryRoute("/library/reading")).toEqual({ kind: "reading" });
    expect(parseLibraryRoute("/library/attention")).toEqual({ kind: "attention" });
    expect(parseLibraryRoute("/library/clips")).toEqual({ kind: "library" });
    expect(parseLibraryRoute("/library/unknown")).toEqual({ kind: "library" });

    expect(libraryRoutePath({ kind: "library" })).toBe("/library");
    expect(libraryRoutePath({ kind: "folder", folderId: 9 })).toBe("/library/f/9");
    expect(libraryRoutePath({ kind: "shared" })).toBe("/library/shared");
    expect(libraryRoutePath({ kind: "recent" })).toBe("/library/recent");
    expect(libraryRoutePath({ kind: "reading" })).toBe("/library/reading");
    expect(libraryRoutePath({ kind: "attention" })).toBe("/library/attention");

    expect(libraryRouteLabel({ kind: "recent" })).toBe("Recently added");
    expect(libraryRouteLabel({ kind: "reading" })).toBe("Continue reading");
    expect(libraryRouteLabel({ kind: "attention" })).toBe("Needs attention");
  });
});

function makeClip(overrides: Partial<IndexWebClip> & { id: number; title: string }): IndexWebClip {
  return {
    url: `https://example.com/article-${overrides.id}`,
    domain: "example.com",
    site_name: "Example",
    author: "",
    published_date: "",
    excerpt: "",
    reading_time_minutes: 5,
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

describe("articles (web_clips) in libraryIndex", () => {
  const fOwned = makeFolder({ id: 10, name: "Reading List" });
  const fSub = makeFolder({ id: 11, name: "Sub", parent: 10 });
  const fShared = makeFolder({ id: 20, name: "Lab Shared", my_role: "viewer", is_shared: true });

  const cRoot = makeClip({ id: 101, title: "Root Article", folder: null, created_at: "2026-11-28T10:00:00Z" });
  const cInFolder = makeClip({
    id: 102,
    title: "Transformer Interpretability",
    author: "Ada Lovelace",
    site_name: "Distill",
    published_date: "2024-05-01",
    folder: 10,
    created_at: "2026-11-27T10:00:00Z",
  });
  const cInSub = makeClip({ id: 103, title: "Subfolder Essay", folder: 11, created_at: "2026-11-26T10:00:00Z" });
  const cFailed = makeClip({
    id: 104,
    title: "Broken Clip",
    folder: 10,
    processing_status: "failed",
    has_embeddings: false,
  });
  const cShared = makeClip({
    id: 105,
    title: "Shared Blog Post",
    folder: null,
    my_role: "viewer",
    is_shared: true,
    owner_name: "Sam",
  });

  const index: LibraryIndex = {
    generated_at: "2026-11-30T18:00:00Z",
    folders: [fOwned, fSub, fShared],
    documents: [
      makeDoc({
        id: 1,
        title: "Alpha Paper",
        publication_year: 2025,
        folder: 10,
        created_at: "2026-11-29T10:00:00Z",
      }),
    ],
    web_clips: [cRoot, cInFolder, cInSub, cFailed, cShared],
  };

  it("includes articles in folder direct & subtree counts", () => {
    const trees = buildFolderTrees(index.folders, index.documents, index.web_clips);
    // fOwned has 1 doc + 2 direct clips (102, 104) = 3 direct, plus 1 clip in fSub = 4 total
    expect(trees.nodeById.get(10)?.directDocCount).toBe(3);
    expect(trees.nodeById.get(10)?.totalDocCount).toBe(4);
    expect(trees.nodeById.get(11)?.directDocCount).toBe(1);
    expect(trees.nodeById.get(11)?.totalDocCount).toBe(1);
  });

  it("selects articles for library root, folders, subfolders, shared, recent, and attention views", () => {
    const trees = buildFolderTrees(index.folders, index.documents, index.web_clips);

    expect(selectViewItems(index, { kind: "library" }, { trees, nowMs: NOW }).webClips.map((c) => c.id)).toEqual([101]);
    expect(
      selectViewItems(index, { kind: "library" }, { trees, includeSubfolders: true, nowMs: NOW }).webClips.map((c) => c.id),
    ).toEqual([101, 102, 103, 104]);

    expect(
      selectViewItems(index, { kind: "folder", folderId: 10 }, { trees, nowMs: NOW }).webClips.map((c) => c.id),
    ).toEqual([102, 104]);
    expect(
      selectViewItems(index, { kind: "folder", folderId: 10 }, { trees, includeSubfolders: true, nowMs: NOW }).webClips.map(
        (c) => c.id,
      ),
    ).toEqual([102, 103, 104]);

    expect(selectViewItems(index, { kind: "shared" }, { trees, nowMs: NOW }).webClips.map((c) => c.id)).toEqual([105]);
    expect(selectViewItems(index, { kind: "attention" }, { trees, nowMs: NOW }).webClips.map((c) => c.id)).toEqual([104]);
    expect(selectViewItems(index, { kind: "reading" }, { trees, nowMs: NOW }).webClips).toEqual([]);
    expect(isClipNeedsAttention(cFailed)).toBe(true);
    expect(isClipNeedsAttention(cRoot)).toBe(false);
  });

  it("searches articles by title, author, site_name and respects folder subtree scope", () => {
    const trees = buildFolderTrees(index.folders, index.documents, index.web_clips);
    const all = searchIndex(index, "distill lovelace");
    expect(all.webClips.map((m) => m.clip.id)).toEqual([102]);
    expect(all.webClips[0].authorRanges).toEqual([[4, 12]]);

    const scoped = searchIndex(index, "root", trees.descendantFolderIds(10));
    expect(scoped.webClips).toEqual([]);
    const scopedSub = searchIndex(index, "essay", trees.descendantFolderIds(10));
    expect(scopedSub.webClips.map((m) => m.clip.id)).toEqual([103]);
  });

  it("interleaves papers and articles cleanly in sortContentRows", () => {
    const rows = sortContentRows(index.documents, [cInFolder], "-year");
    expect(rows.map((r) => (r.kind === "doc" ? `d:${r.doc.id}` : `c:${r.clip.id}`))).toEqual(["d:1", "c:102"]);

    const byTitle = sortContentRows(index.documents, [cInFolder], "title");
    expect(byTitle.map((r) => (r.kind === "doc" ? `d:${r.doc.id}` : `c:${r.clip.id}`))).toEqual(["d:1", "c:102"]);
  });
});
