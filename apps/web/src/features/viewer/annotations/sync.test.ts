import { describe, expect, it } from "vitest";
import type { Annotation as EngineAnnotation } from "@embedpdf/react/annotation";

import {
  bundleFromRows,
  canDeleteComment,
  canDeleteRow,
  canEditComment,
  canEditRow,
  canReplyComment,
  changedFields,
  createFromEngine,
  diffRows,
  draftFromRow,
  filterPollDiff,
  httpStatus,
  isNotFoundError,
  isPollStale,
  isTextMarkup,
  kindOf,
  kindOfSubtype,
  newClientId,
  patchFromEngine,
  quadToRect,
  rectToQuad,
  type AnnotationRow,
} from "./sync";

const page = { kind: "objectNumber", objectNumber: 5 } as const;
const ref = { kind: "objectNumber", page, objectNumber: 14 } as const;

// Only the fields sync.ts reads; the engine's records carry many more.
function engine(fields: Record<string, unknown>): EngineAnnotation {
  return { ref, page, nm: "nm-1", contents: null, color: "#ffd54f", ...fields } as unknown as EngineAnnotation;
}

const highlight = engine({
  subtype: "highlight",
  rect: { x: 54, y: 117.66, width: 211.86, height: 22.71 },
  quadPoints: [
    rectToQuad([54, 117.66, 265.86, 128.37]),
    rectToQuad([54, 129.664, 239.481, 140.37]),
  ],
});

const ink = engine({
  subtype: "ink",
  rect: { x: 385.5, y: 129, width: 81, height: 36 },
  inkList: [[{ x: 390.123, y: 130 }, { x: 420, y: 160 }]],
  strokeWidth: 3,
  color: "#E03131",
});

const note = engine({ subtype: "text", rect: { x: 566, y: 47, width: 20, height: 20 }, contents: "See §2" });

function row(fields: Partial<AnnotationRow> = {}): AnnotationRow {
  return {
    id: 1,
    client_id: "c-1",
    document: 7,
    user: { id: 10, username: "alice", first_name: "Alice", last_name: "Smith" },
    kind: "highlight",
    page_index: 0,
    rects: [[54, 117.66, 265.86, 128.37]],
    ink: [],
    text: "quoted",
    comment: "",
    color: "#FFD54F",
    font_size: null,
    tags: [],
    resolved_at: null,
    resolved_by: null,
    comments: [],
    sort_key: "",
    created_at: "2026-11-26T00:00:00Z",
    updated_at: "2026-11-26T00:00:00Z",
    ...fields,
  };
}

describe("kinds", () => {
  it("maps the subtypes we store and ignores the rest", () => {
    expect(kindOfSubtype("highlight")).toBe("highlight");
    expect(kindOfSubtype("underline")).toBe("underline");
    expect(kindOfSubtype("strikeout")).toBe("strikeout");
    expect(kindOfSubtype("squiggly")).toBe("squiggly");
    expect(kindOfSubtype("square")).toBe("area");
    expect(kindOfSubtype("free-text")).toBe("freetext");
    expect(kindOfSubtype("ink")).toBe("ink");
    expect(kindOfSubtype("text")).toBe("note");
    expect(kindOfSubtype("link")).toBeNull();
    expect(kindOfSubtype("popup")).toBeNull();
    expect(kindOfSubtype("circle")).toBeNull();
  });
  it("knows the text markup kinds", () => {
    expect(["highlight", "underline", "strikeout", "squiggly"].every(isTextMarkup)).toBe(true);
    expect(isTextMarkup("area")).toBe(false);
    expect(isTextMarkup(null)).toBe(false);
  });
});

describe("geometry", () => {
  it("round-trips a rect through a quad", () => {
    expect(quadToRect(rectToQuad([1, 2, 3, 4]))).toEqual([1, 2, 3, 4]);
  });
  it("takes the upright box around a skewed quad and rounds to 0.01 pt", () => {
    const quad = {
      upperLeft: { x: 10.004, y: 5 },
      upperRight: { x: 30, y: 4 },
      lowerLeft: { x: 11, y: 15 },
      lowerRight: { x: 31.006, y: 16 },
    };
    expect(quadToRect(quad)).toEqual([10, 4, 31.01, 16]);
  });
});

describe("createFromEngine", () => {
  it("makes a highlight body with one rect per line and the quote", () => {
    const body = createFromEngine(highlight, { documentId: 7, pageIndex: 0, clientId: "nm-1", quote: "hello" });
    expect(body).toEqual({
      client_id: "nm-1",
      document: 7,
      kind: "highlight",
      page_index: 0,
      text: "hello",
      rects: [
        [54, 117.66, 265.86, 128.37],
        [54, 129.66, 239.48, 140.37],
      ],
      ink: [],
      comment: "",
      color: "#FFD54F",
      font_size: null,
    });
  });
  it("keeps the quote for every text markup kind", () => {
    for (const subtype of ["underline", "strikeout", "squiggly"]) {
      const body = createFromEngine(engine({ ...highlight, subtype, color: "#ff6b6b" }), {
        documentId: 7, pageIndex: 0, clientId: "nm-1", quote: "words",
      });
      expect(body).toMatchObject({ kind: subtype, text: "words", color: "#FF6B6B", rects: [[54, 117.66, 265.86, 128.37], [54, 129.66, 239.48, 140.37]] });
    }
  });
  it("makes an area body from its box", () => {
    const area = engine({ subtype: "square", rect: { x: 99, y: 99, width: 202, height: 102 }, box: { x: 100, y: 100, width: 200, height: 100 }, contents: "Fig. 2" });
    const body = createFromEngine(area, { documentId: 7, pageIndex: 1, clientId: "nm-4", quote: "ignored" });
    expect(body).toMatchObject({ kind: "area", rects: [[100, 100, 300, 200]], comment: "Fig. 2", text: "", ink: [], font_size: null });
  });
  it("makes a text box body: its text as the comment, its text colour and size", () => {
    const box = engine({
      subtype: "free-text", rect: { x: 72, y: 72, width: 180, height: 40 }, box: { x: 72, y: 72, width: 180, height: 40 },
      contents: "Typed", fontColor: "#1c7ed6", fontSize: 14, color: "#000000",
    });
    expect(createFromEngine(box, { documentId: 7, pageIndex: 0, clientId: "nm-5" })).toMatchObject({
      kind: "freetext", rects: [[72, 72, 252, 112]], comment: "Typed", color: "#1C7ED6", font_size: 14, text: "",
    });
    expect(patchFromEngine(engine({ subtype: "free-text", rect: { x: 0, y: 0, width: 1, height: 1 }, fontColor: null }))).toMatchObject({
      color: "#212529", font_size: 12,
    });
  });
  it("makes an ink body with strokes and its bounding box", () => {
    const body = createFromEngine(ink, { documentId: 7, pageIndex: 2, clientId: "nm-2" });
    expect(body?.kind).toBe("ink");
    expect(body?.rects).toEqual([[385.5, 129, 466.5, 165]]);
    expect(body?.ink).toEqual([{ points: [[390.12, 130], [420, 160]], width: 3 }]);
    expect(body?.color).toBe("#E03131");
    expect(body?.text).toBe("");
  });
  it("makes a note body with its comment", () => {
    const body = createFromEngine(note, { documentId: 7, pageIndex: 0, clientId: "nm-3", quote: "ignored" });
    expect(body).toMatchObject({ kind: "note", rects: [[566, 47, 586, 67]], comment: "See §2", text: "" });
  });
  it("skips kinds we don't store and pages that aren't found", () => {
    expect(createFromEngine(engine({ subtype: "link" }), { documentId: 7, pageIndex: 0, clientId: "x" })).toBeNull();
    expect(createFromEngine(highlight, { documentId: 7, pageIndex: -1, clientId: "x" })).toBeNull();
  });
  it("falls back to the default colour for a missing one", () => {
    expect(patchFromEngine(engine({ subtype: "text", rect: { x: 0, y: 0, width: 1, height: 1 }, color: null }))?.color).toBe(
      "#FFD54F",
    );
  });
});

describe("changedFields", () => {
  it("is null when nothing changed, colour case aside", () => {
    expect(changedFields(row({ color: "#ffd54f" }), patchFromEngine(highlight)!)).toEqual({
      rects: [
        [54, 117.66, 265.86, 128.37],
        [54, 129.66, 239.48, 140.37],
      ],
    });
    const same = patchFromEngine(highlight)!;
    expect(changedFields(row({ rects: same.rects }), same)).toBeNull();
  });
  it("lists only what changed", () => {
    const patch = { ...patchFromEngine(highlight)!, comment: "new", color: "#4DABF7" };
    expect(changedFields(row({ rects: patch.rects }), patch)).toEqual({ comment: "new", color: "#4DABF7" });
  });
  it("sends a change of markup kind and of font size", () => {
    const patch = patchFromEngine(engine({ ...highlight, subtype: "squiggly" }))!;
    expect(changedFields(row({ rects: patch.rects }), patch)).toEqual({ kind: "squiggly" });
    const box = patchFromEngine(engine({ subtype: "free-text", rect: { x: 0, y: 0, width: 10, height: 10 }, fontSize: 18, fontColor: "#212529", contents: "a" }))!;
    expect(changedFields(row({ kind: "freetext", rects: box.rects, comment: "a", color: "#212529", font_size: 12, text: "" }), box)).toEqual({ font_size: 18 });
  });
});

describe("draftFromRow", () => {
  it("rebuilds a highlight, locked when it isn't ours to edit", () => {
    const draft = draftFromRow(row({ comment: "c" }), { editable: false }) as Record<string, unknown>;
    expect(draft).toMatchObject({
      subtype: "highlight",
      nm: "c-1",
      author: "Alice Smith",
      contents: "c",
      locked: true,
      color: "#FFD54F",
    });
    expect(draft.quadPoints).toEqual([rectToQuad([54, 117.66, 265.86, 128.37])]);
  });
  it("rebuilds ink and notes", () => {
    const inkDraft = draftFromRow(
      row({ kind: "ink", ink: [{ points: [[1, 2], [3, 4]], width: 2 }], rects: [[1, 2, 3, 4]] }),
      { editable: true },
    ) as Record<string, unknown>;
    expect(inkDraft).toMatchObject({ subtype: "ink", strokeWidth: 2, locked: false, inkList: [[{ x: 1, y: 2 }, { x: 3, y: 4 }]] });
    const noteDraft = draftFromRow(row({ kind: "note", rects: [[566, 47, 586, 67]], comment: "" }), { editable: true });
    expect(noteDraft).toMatchObject({ subtype: "text", rect: { x: 566, y: 47, width: 20, height: 20 }, contents: null });
  });
  it("rebuilds text markup, areas and text boxes", () => {
    expect(draftFromRow(row({ kind: "strikeout" }), { editable: true })).toMatchObject({ subtype: "strikeout", quadPoints: [rectToQuad([54, 117.66, 265.86, 128.37])] });
    const area = draftFromRow(row({ kind: "area", rects: [[10, 20, 110, 70]], text: "", color: "#51cf66" }), { editable: true });
    expect(area).toMatchObject({ subtype: "square", rect: { x: 10, y: 20, width: 100, height: 50 }, strokeWidth: 2, color: "#51CF66", interiorColor: null });
    const box = draftFromRow(row({ kind: "freetext", rects: [[10, 20, 190, 60]], text: "", comment: "Hello", color: "#1C7ED6", font_size: 16 }), { editable: false });
    expect(box).toMatchObject({
      subtype: "free-text", rect: { x: 10, y: 20, width: 180, height: 40 }, contents: "Hello", fontColor: "#1C7ED6", fontSize: 16,
      strokeWidth: 0, locked: true, lockedContents: true,
    });
    expect(draftFromRow(row({ kind: "freetext", rects: [[0, 0, 1, 1]], comment: "", font_size: null }), { editable: true })).toMatchObject({ contents: "", fontSize: 12 });
  });
  it("refuses rows it can't draw", () => {
    expect(draftFromRow(row({ kind: "ink", ink: [] }), { editable: true })).toBeNull();
    expect(draftFromRow(row({ kind: "area", rects: [] }), { editable: true })).toBeNull();
  });
});

describe("kindOf", () => {
  it("skips replies in comment threads, which are text annotations too", () => {
    expect(kindOf({ subtype: "text" })).toBe("note");
    expect(kindOf({ subtype: "text", reply: { to: ref, type: "reply" } })).toBeNull();
    expect(patchFromEngine(engine({ subtype: "text", rect: { x: 0, y: 0, width: 20, height: 20 }, reply: { to: ref, type: "reply" } }))).toBeNull();
  });
  it("tells the highlighter pen from a drawing by its intent", () => {
    expect(kindOf({ subtype: "ink" })).toBe("ink");
    expect(kindOf({ subtype: "ink", intent: "ink-highlight" })).toBe("ink_highlight");
  });
});

describe("the highlighter pen", () => {
  const pen = engine({
    subtype: "ink",
    intent: "ink-highlight",
    rect: { x: 94, y: 114, width: 112, height: 12 },
    inkList: [[{ x: 100, y: 120 }, { x: 200, y: 120 }]],
    strokeWidth: 12,
    color: "#FFD54F",
  });
  it("is stored as ink_highlight with its strokes and no quote", () => {
    const body = createFromEngine(pen, { documentId: 7, pageIndex: 0, clientId: "nm-4", quote: "ignored" });
    expect(body).toMatchObject({ kind: "ink_highlight", ink: [{ points: [[100, 120], [200, 120]], width: 12 }], text: "" });
  });
  it("comes back as multiplied ink with its intent", () => {
    const stored = row({ kind: "ink_highlight", rects: [[94, 114, 206, 126]], text: "", ink: [{ points: [[100, 120], [200, 120]], width: 12 }] });
    expect(draftFromRow(stored, { editable: true })).toMatchObject({ subtype: "ink", intent: "ink-highlight", strokeWidth: 12 });
    const pages = [{ ref: page, size: { width: 612, height: 792 } }];
    expect(bundleFromRows([stored], pages).items[0].data).toMatchObject({ subtype: "ink", intent: "ink-highlight", blendMode: "multiply" });
    // A plain drawing stays unblended.
    const drawing = row({ kind: "ink", text: "", ink: [{ points: [[1, 1], [2, 2]], width: 2 }] });
    expect(bundleFromRows([drawing], pages).items[0].data).toMatchObject({ blendMode: "normal" });
    expect(draftFromRow(drawing, { editable: true })).not.toHaveProperty("intent");
  });
});

describe("bundleFromRows", () => {
  const pages = [
    { ref: page, size: { width: 612, height: 792 } },
    { ref: { kind: "objectNumber", objectNumber: 6 } as const, size: { width: 612, height: 792 } },
  ];
  it("keeps each row's author, dates and name, and locks what the user can't edit", () => {
    const bundle = bundleFromRows(
      [row(), row({ client_id: "c-2", page_index: 1, user: { id: 11, username: "bob" } })],
      pages,
      (r) => r.user.id !== 10,
    );
    expect(bundle).toMatchObject({ format: "embedpdf/annotations", version: 1, resources: {} });
    expect(bundle.pages.map((p) => p.position)).toEqual([0, 1]);
    const [mine, theirs] = bundle.items.map((i) => i.data as unknown as Record<string, unknown>);
    expect(mine).toMatchObject({ nm: "c-1", userId: "10", createdBy: "10", author: "Alice Smith", locked: false, blendMode: "multiply" });
    expect(mine.createdAt).toBe("2026-11-26T00:00:00Z");
    expect(mine.rect).toEqual({ x: 54, y: 117.66, width: 211.86, height: 128.37 - 117.66 });
    expect(theirs).toMatchObject({ nm: "c-2", userId: "11", author: "bob", locked: true, lockedContents: true, page: pages[1].ref });
  });
  it("leaves out rows on pages the document doesn't have, and rows it can't draw", () => {
    const bundle = bundleFromRows([row({ page_index: 5 }), row({ kind: "ink", ink: [] })], pages);
    expect(bundle.items).toEqual([]);
    expect(bundle.pages).toEqual([]);
  });
  it("bounds ink by its strokes, widths included", () => {
    const bundle = bundleFromRows([row({ kind: "ink", rects: [], ink: [{ points: [[10, 20], [30, 50]], width: 4 }] })], pages);
    expect((bundle.items[0].data as unknown as { rect: unknown }).rect).toEqual({ x: 8, y: 18, width: 24, height: 34 });
  });
});

describe("diffRows", () => {
  it("finds added, changed, metaChanged and removed rows", () => {
    const known = new Map([
      ["a", row({ client_id: "a" })],
      ["b", row({ client_id: "b" })],
      ["c", row({ client_id: "c" })],
      ["m", row({ client_id: "m", id: 2 })],
    ]);
    const fresh = [
      row({ client_id: "a" }),
      row({ client_id: "b", updated_at: "2026-11-27T00:00:00Z" }),
      row({
        client_id: "m",
        id: 2,
        comments: [
          {
            id: 99,
            annotation: 2,
            user: { id: 11, username: "bob" },
            body: "New reply",
            created_at: "2026-11-28T01:00:00Z",
            edited_at: null,
          },
        ],
      }),
      row({ client_id: "d" }),
    ];
    const diff = diffRows(known, fresh);
    expect(diff.added.map((r) => r.client_id)).toEqual(["d"]);
    expect(diff.changed.map((r) => r.client_id)).toEqual(["b"]);
    expect(diff.metaChanged.map((r) => r.client_id)).toEqual(["m"]);
    expect(diff.removed).toEqual(["c"]);
  });
});

describe("permissions", () => {
  const mine = row();
  it("lets authors edit while they may comment", () => {
    expect(canEditRow(mine, 10, "commenter")).toBe(true);
    expect(canEditRow(mine, 10, "owner")).toBe(true);
    expect(canEditRow(mine, 10, "viewer")).toBe(false);
    expect(canEditRow(mine, 11, "owner")).toBe(false);
  });
  it("lets the document owner delete anyone's", () => {
    expect(canDeleteRow(mine, 11, "owner")).toBe(true);
    expect(canDeleteRow(mine, 11, "commenter")).toBe(false);
  });
  it("applies the same role rules to comment replies", () => {
    const reply = { user: { id: 10, username: "alice" } };
    expect(canReplyComment("owner")).toBe(true);
    expect(canReplyComment("commenter")).toBe(true);
    expect(canReplyComment("viewer")).toBe(false);
    expect(canEditComment(reply, 10, "commenter")).toBe(true);
    expect(canEditComment(reply, 10, "viewer")).toBe(false);
    expect(canEditComment(reply, 11, "owner")).toBe(false);
    expect(canDeleteComment(reply, 11, "owner")).toBe(true);
    expect(canDeleteComment(reply, 11, "commenter")).toBe(false);
    expect(canDeleteComment(reply, 10, "viewer")).toBe(false);
  });
});

describe("poll & delete race guards", () => {
  it("recognises 404 responses without matching other errors", () => {
    expect(httpStatus({ response: { status: 404 } })).toBe(404);
    expect(isNotFoundError({ response: { status: 404 } })).toBe(true);
    expect(isNotFoundError({ response: { status: 500 } })).toBe(false);
    expect(isNotFoundError(new Error("Network Error"))).toBe(false);
    expect(isNotFoundError(null)).toBe(false);
  });

  it("treats polls as stale when a local mutation happened or is still in flight", () => {
    expect(isPollStale(3, 3, 0)).toBe(false);
    expect(isPollStale(3, 4, 0)).toBe(true);
    expect(isPollStale(3, 3, 1)).toBe(true);
  });

  it("strips in-flight creating, deleting and updating rows from a poll diff", () => {
    const diff = {
      added: [row({ client_id: "creating-1" }), row({ client_id: "deleting-1" }), row({ client_id: "remote-1" })],
      changed: [row({ client_id: "updating-1" }), row({ client_id: "deleting-1" }), row({ client_id: "remote-2" })],
      metaChanged: [row({ client_id: "deleting-1" }), row({ client_id: "remote-3" })],
      removed: ["creating-1", "deleting-1", "remote-4"],
    };
    const filtered = filterPollDiff(diff, {
      creating: new Set(["creating-1"]),
      deleting: new Set(["deleting-1"]),
      updating: new Set(["updating-1"]),
    });
    expect(filtered.added.map((r) => r.client_id)).toEqual(["remote-1"]);
    expect(filtered.changed.map((r) => r.client_id)).toEqual(["remote-2"]);
    expect(filtered.metaChanged.map((r) => r.client_id)).toEqual(["remote-3"]);
    expect(filtered.removed).toEqual(["remote-4"]);
  });
});

describe("newClientId", () => {
  it("is a v4 UUID", () => {
    expect(newClientId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
