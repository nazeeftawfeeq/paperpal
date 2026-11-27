import { describe, expect, it } from "vitest";
import type { AnnotationRow } from "../../annotations/sync";
import {
  DEFAULT_FILTERS,
  activeFilterCount,
  addTagsToList,
  countFacets,
  filterAnnotations,
  formatAnnotationsMarkdown,
  removeTagsFromList,
  stepAnnotation,
} from "./model";

function row(over: Partial<AnnotationRow> & { id: number; client_id: string }): AnnotationRow {
  return {
    document: 1,
    user: { id: 1, username: "alice", first_name: "Alice", last_name: "" },
    kind: "highlight",
    page_index: 0,
    rects: [[10, 20, 100, 32]],
    ink: [],
    text: "Default highlighted quote",
    comment: "",
    color: "#FFD54F",
    font_size: null,
    tags: [],
    resolved_at: null,
    resolved_by: null,
    comments: [],
    sort_key: "00000:00020:00010",
    created_at: "2026-11-27T10:00:00Z",
    updated_at: "2026-11-27T10:00:00Z",
    ...over,
  };
}

const SAMPLE: AnnotationRow[] = [
  row({
    id: 1,
    client_id: "a",
    kind: "highlight",
    page_index: 0,
    color: "#FFD54F",
    text: "Gradient descent converges quickly",
    comment: "Core result",
    tags: ["Methods", "key"],
    sort_key: "00000:00050:00010",
    created_at: "2026-11-27T10:00:00Z",
  }),
  row({
    id: 2,
    client_id: "b",
    kind: "area",
    page_index: 2,
    color: "#51CF66",
    text: "",
    comment: "Figure 2 ablation table",
    tags: ["methods"],
    user: { id: 2, username: "bob", first_name: "Bob", last_name: "Lee" },
    sort_key: "00002:00100:00020",
    created_at: "2026-11-27T12:00:00Z",
  }),
  row({
    id: 3,
    client_id: "c",
    kind: "note",
    page_index: 4,
    color: "#FF6B6B",
    text: "",
    comment: "Disagree with this baseline",
    tags: ["critique"],
    sort_key: "00004:00030:00010",
    created_at: "2026-11-27T11:00:00Z",
  }),
];

const meaning = (hex: string) =>
  ({ "#FFD54F": "Important", "#FF6B6B": "Disagree", "#51CF66": "Method" })[hex.toUpperCase()] ?? null;

describe("filterAnnotations & sorting", () => {
  it("sorts by page order by default and by newest created_at when asked", () => {
    expect(filterAnnotations(SAMPLE, DEFAULT_FILTERS).map((r) => r.client_id)).toEqual(["a", "b", "c"]);
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, sort: "newest" }).map((r) => r.client_id)).toEqual(["b", "c", "a"]);
  });

  it("filters by kind, colour, tag (case-insensitive), author and page range", () => {
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, kinds: ["area", "note"] }).map((r) => r.client_id)).toEqual(["b", "c"]);
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, colors: ["#51cf66"] }).map((r) => r.client_id)).toEqual(["b"]);
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, tags: ["METHODS"] }).map((r) => r.client_id)).toEqual(["a", "b"]);
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, authors: [2] }).map((r) => r.client_id)).toEqual(["b"]);
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, pageFrom: 2, pageTo: 4 }).map((r) => r.client_id)).toEqual(["b"]);
    // Reversed range still works as 2..5
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, pageFrom: 5, pageTo: 2 }).map((r) => r.client_id)).toEqual(["b", "c"]);
  });

  it("searches across quote, comment, tags, author and colour meaning", () => {
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, query: "gradient core" }, meaning).map((r) => r.client_id)).toEqual(["a"]);
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, query: "bob ablation" }, meaning).map((r) => r.client_id)).toEqual(["b"]);
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, query: "disagree" }, meaning).map((r) => r.client_id)).toEqual(["c"]);
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, query: "critique" }, meaning).map((r) => r.client_id)).toEqual(["c"]);
    expect(filterAnnotations(SAMPLE, { ...DEFAULT_FILTERS, query: "important" }, meaning).map((r) => r.client_id)).toEqual(["a"]);
  });

  it("counts active filters cleanly", () => {
    expect(activeFilterCount(DEFAULT_FILTERS)).toBe(0);
    expect(
      activeFilterCount({
        ...DEFAULT_FILTERS,
        kinds: ["highlight", "note"],
        colors: ["#FFD54F"],
        pageFrom: 2,
        pageTo: 5,
      }),
    ).toBe(4);
  });
});

describe("countFacets", () => {
  it("groups tags case-insensitively and counts kinds, colours and authors", () => {
    const facets = countFacets(SAMPLE);
    expect(facets.kinds.get("highlight")).toBe(1);
    expect(facets.kinds.get("area")).toBe(1);
    expect(facets.colors.get("#FFD54F")).toBe(1);
    expect(facets.tags).toEqual([
      { name: "critique", count: 1 },
      { name: "key", count: 1 },
      { name: "Methods", count: 2 },
    ]);
    expect(facets.authors.map((a) => [a.user.username, a.count])).toEqual([
      ["alice", 2],
      ["bob", 1],
    ]);
  });
});

describe("stepAnnotation", () => {
  it("steps forward and backward with wrap-around from the active annotation", () => {
    expect(stepAnnotation(SAMPLE, "a", 0, 1)?.client_id).toBe("b");
    expect(stepAnnotation(SAMPLE, "c", 4, 1)?.client_id).toBe("a");
    expect(stepAnnotation(SAMPLE, "a", 0, -1)?.client_id).toBe("c");
    expect(stepAnnotation(SAMPLE, "b", 2, -1)?.client_id).toBe("a");
  });

  it("picks relative to the current page when no annotation is active", () => {
    expect(stepAnnotation(SAMPLE, null, 1, 1)?.client_id).toBe("b");
    expect(stepAnnotation(SAMPLE, null, 5, 1)?.client_id).toBe("a");
    expect(stepAnnotation(SAMPLE, null, 3, -1)?.client_id).toBe("b");
    expect(stepAnnotation(SAMPLE, null, 0, -1)?.client_id).toBe("a");
    expect(stepAnnotation([], null, 0, 1)).toBeNull();
  });
});

describe("tag list helpers", () => {
  it("adds unique tags (ignoring case) and removes tags", () => {
    expect(addTagsToList(["Methods"], ["methods", "  New  Tag ", "key"])).toEqual(["Methods", "New Tag", "key"]);
    expect(removeTagsFromList(["Methods", "key"], ["METHODS"])).toEqual(["key"]);
  });
});

describe("formatAnnotationsMarkdown", () => {
  it("formats quotes, comments, colour meanings, pages, authors and tags", () => {
    const md = formatAnnotationsMarkdown([SAMPLE[0], SAMPLE[1]], { title: "My Paper", meaningOf: meaning });
    expect(md).toContain("## My Paper");
    expect(md).toContain("> Gradient descent converges quickly");
    expect(md).toContain("Core result");
    expect(md).toContain("*Highlight (Important) · p. 1 · Alice · #Methods #key*");
    expect(md).toContain("---");
    expect(md).toContain("Figure 2 ablation table");
    expect(md).toContain("*Area (Method) · p. 3 · Bob Lee · #methods*");
  });

  it("handles annotations with neither quote nor comment", () => {
    const bare = row({ id: 9, client_id: "x", kind: "area", page_index: 1, text: "", comment: "" });
    const md = formatAnnotationsMarkdown([bare]);
    expect(md).toContain("*(Area on p. 2)*");
    expect(md).toContain("*Area · p. 2 · Alice*");
  });
});
