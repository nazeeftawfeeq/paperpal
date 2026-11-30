import { describe, expect, it } from "vitest";

import type { IndexDocument, IndexFolder } from "../../lib/api";
import {
  LIBRARY_DRAG_MIME,
  decodeDragPayload,
  dragBadgeLabel,
  dragPayloadForRow,
  dropRejection,
  encodeDragPayload,
  isFileDrag,
  isLibraryDrag,
  type DropContext,
} from "./libraryDnd";
import { buildFolderTrees } from "./libraryIndex";
import type { LibraryRow } from "./types";

function folder(id: number, parent: number | null, my_role: IndexFolder["my_role"] = "owner"): IndexFolder {
  return {
    id,
    name: `F${id}`,
    parent,
    my_role,
    is_shared: my_role !== "owner",
    owner_name: my_role === "owner" ? null : "Sam",
    created_at: "2026-11-20T10:00:00Z",
  };
}

function doc(id: number, folderId: number | null, my_role: IndexDocument["my_role"] = "owner"): IndexDocument {
  return {
    id,
    title: `doc${id}.pdf`,
    extracted_title: "",
    author: "",
    publication_year: null,
    journal: "",
    doi: "",
    folder: folderId,
    created_at: "2026-11-20T10:00:00Z",
    updated_at: "2026-11-20T10:00:00Z",
    my_role,
    is_shared: my_role !== "owner",
    owner_name: my_role === "owner" ? null : "Sam",
    processing_status: "completed",
    ai_skipped: false,
    processing_error: "",
    page_count: 3,
    size_bytes: 1000,
    last_read_at: null,
    last_read_page: null,
    annotation_count: 0,
    has_note: false,
  };
}

// Owned: 1 (root) > 2 > 3; 4 (root). Shared: 9 (root).
const folders = [folder(1, null), folder(2, 1), folder(3, 2), folder(4, null), folder(9, null, "viewer")];
const docs = [doc(10, null), doc(11, 1), doc(12, 2), doc(20, 9, "viewer")];

function ctx(): DropContext {
  const trees = buildFolderTrees(folders, docs);
  return {
    foldersById: trees.byId,
    docFolderById: new Map(docs.map((d) => [d.id, d.folder])),
    descendantFolderIds: trees.descendantFolderIds,
  };
}

function rows(): Map<string, LibraryRow> {
  const map = new Map<string, LibraryRow>();
  for (const f of folders) map.set(`folder:${f.id}`, { kind: "folder", folder: f });
  for (const d of docs) map.set(`doc:${d.id}`, { kind: "doc", doc: d });
  return map;
}

describe("drag payload encoding", () => {
  it("round-trips and de-duplicates ids", () => {
    const raw = encodeDragPayload({ docs: [1, 2, 2], folders: [3] });
    expect(decodeDragPayload(raw)).toEqual({ docs: [1, 2], folders: [3] });
  });

  it("rejects malformed, empty or non-integer payloads", () => {
    expect(decodeDragPayload(null)).toBeNull();
    expect(decodeDragPayload("")).toBeNull();
    expect(decodeDragPayload("not json")).toBeNull();
    expect(decodeDragPayload("[]")).toBeNull();
    expect(decodeDragPayload('{"docs":[],"folders":[]}')).toBeNull();
    expect(decodeDragPayload('{"docs":[1.5]}')).toBeNull();
    expect(decodeDragPayload('{"docs":["1"]}')).toBeNull();
    expect(decodeDragPayload('{"docs":[-1]}')).toBeNull();
    expect(decodeDragPayload('{"docs":[7]}')).toEqual({ docs: [7], folders: [] });
  });
});

describe("dragPayloadForRow", () => {
  it("carries just the row when it isn't selected", () => {
    expect(dragPayloadForRow("doc:10", new Set(["doc:11"]), rows())).toEqual({ docs: [10], folders: [] });
  });

  it("carries the whole selection when the dragged row is selected, skipping shared items", () => {
    const selected = new Set(["doc:10", "folder:4", "doc:20", "folder:9"]);
    expect(dragPayloadForRow("doc:10", selected, rows())).toEqual({ docs: [10], folders: [4] });
  });

  it("returns null for a shared row or unknown key", () => {
    expect(dragPayloadForRow("doc:20", new Set(), rows())).toBeNull();
    expect(dragPayloadForRow("folder:9", new Set(), rows())).toBeNull();
    expect(dragPayloadForRow("doc:999", new Set(), rows())).toBeNull();
  });
});

describe("dropRejection", () => {
  it("accepts moving a root paper into an owned folder", () => {
    expect(dropRejection({ docs: [10], folders: [] }, 1, ctx())).toBeNull();
  });

  it("accepts moving a nested paper back to the root", () => {
    expect(dropRejection({ docs: [12], folders: [] }, null, ctx())).toBeNull();
  });

  it("rejects an empty payload", () => {
    expect(dropRejection(null, 1, ctx())).toBe("empty");
    expect(dropRejection({ docs: [], folders: [] }, 1, ctx())).toBe("empty");
  });

  it("rejects shared or unknown destinations", () => {
    expect(dropRejection({ docs: [10], folders: [] }, 9, ctx())).toBe("not-owned");
    expect(dropRejection({ docs: [10], folders: [] }, 404, ctx())).toBe("not-owned");
  });

  it("rejects dropping a folder into itself or a descendant", () => {
    expect(dropRejection({ docs: [], folders: [1] }, 1, ctx())).toBe("into-self");
    expect(dropRejection({ docs: [], folders: [1] }, 3, ctx())).toBe("into-self");
    expect(dropRejection({ docs: [10], folders: [2] }, 3, ctx())).toBe("into-self");
  });

  it("rejects when every item already sits in the destination", () => {
    expect(dropRejection({ docs: [11], folders: [2] }, 1, ctx())).toBe("already-here");
    expect(dropRejection({ docs: [10], folders: [1, 4] }, null, ctx())).toBe("already-here");
  });

  it("accepts a mixed drop when at least one item would move", () => {
    expect(dropRejection({ docs: [11, 10], folders: [] }, 1, ctx())).toBeNull();
    expect(dropRejection({ docs: [], folders: [2, 4] }, 1, ctx())).toBeNull();
  });
});

describe("drag badge and type checks", () => {
  it("labels single papers, single folders and mixed drags", () => {
    expect(dragBadgeLabel({ docs: [1], folders: [] })).toBe("Moving 1 paper");
    expect(dragBadgeLabel({ docs: [], folders: [1] })).toBe("Moving 1 folder");
    expect(dragBadgeLabel({ docs: [1, 2], folders: [3] })).toBe("Moving 3 items");
  });

  it("tells library drags from OS file drags", () => {
    expect(isLibraryDrag([LIBRARY_DRAG_MIME, "text/uri-list"])).toBe(true);
    expect(isLibraryDrag(["Files"])).toBe(false);
    expect(isFileDrag(["Files"])).toBe(true);
    expect(isFileDrag(["Files", LIBRARY_DRAG_MIME])).toBe(false);
    expect(isFileDrag(["text/plain"])).toBe(false);
  });
});
