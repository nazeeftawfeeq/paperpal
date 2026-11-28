/**
 * Pure logic for the Annotations log (specs/viewer.md Phase 4): filtering by type, colour,
 * tag, author, page range and text search; sorting by page order or newest; facet counts;
 * `[` / `]` stepping between annotations; and Markdown export for multi-select copy.
 * Unit-tested in model.test.ts.
 */
import { authorName, isTextMarkup, type AnnotationAuthor, type AnnotationKind, type AnnotationRow } from "../../annotations/sync";

export type AnnotationSort = "page" | "newest";

export interface AnnotationFilters {
  query: string;
  kinds: AnnotationKind[];
  /** Uppercase `#RRGGBB` hex values. */
  colors: string[];
  /** Tag names (matched case-insensitively). */
  tags: string[];
  /** Author user IDs. */
  authors: number[];
  /** 1-based inclusive start page, or null for no lower bound. */
  pageFrom: number | null;
  /** 1-based inclusive end page, or null for no upper bound. */
  pageTo: number | null;
  sort: AnnotationSort;
}

export const DEFAULT_FILTERS: AnnotationFilters = {
  query: "",
  kinds: [],
  colors: [],
  tags: [],
  authors: [],
  pageFrom: null,
  pageTo: null,
  sort: "page",
};

export const KIND_LABEL: Record<AnnotationKind, string> = {
  highlight: "Highlight",
  underline: "Underline",
  strikeout: "Strike-through",
  squiggly: "Squiggly",
  ink_highlight: "Highlighter pen",
  area: "Area",
  note: "Comment pin",
  freetext: "Text box",
  ink: "Drawing",
};

/** Display order for the type filter pills. */
export const KIND_ORDER: readonly AnnotationKind[] = [
  "highlight",
  "underline",
  "strikeout",
  "squiggly",
  "ink_highlight",
  "area",
  "note",
  "freetext",
  "ink",
];

/** How many filter facets (excluding sort and search text) are active, for the Filter button badge. */
export function activeFilterCount(f: AnnotationFilters): number {
  let n = 0;
  if (f.kinds.length) n += f.kinds.length;
  if (f.colors.length) n += f.colors.length;
  if (f.tags.length) n += f.tags.length;
  if (f.authors.length) n += f.authors.length;
  if (f.pageFrom !== null || f.pageTo !== null) n += 1;
  return n;
}

export function hasAnyFilter(f: AnnotationFilters): boolean {
  return !!f.query.trim() || activeFilterCount(f) > 0;
}

export function toggleItem<T>(list: readonly T[], item: T, eq: (a: T, b: T) => boolean = (a, b) => a === b): T[] {
  return list.some((x) => eq(x, item)) ? list.filter((x) => !eq(x, item)) : [...list, item];
}

/** Sort rows either in reading order (page → top → left → created) or newest created first. */
export function sortAnnotations(rows: readonly AnnotationRow[], sort: AnnotationSort): AnnotationRow[] {
  const copy = [...rows];
  if (sort === "newest") {
    return copy.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
  }
  return copy.sort(
    (a, b) => a.page_index - b.page_index || a.sort_key.localeCompare(b.sort_key) || a.created_at.localeCompare(b.created_at),
  );
}

/**
 * Filter and sort annotations. Every active facet must match (AND between facets, OR within a
 * multi-select facet). Text search matches words across quote, comment, tags, author and colour
 * meaning (case-insensitively).
 */
export function filterAnnotations(
  rows: readonly AnnotationRow[],
  filters: AnnotationFilters,
  meaningOf: (color: string) => string | null = () => null,
): AnnotationRow[] {
  const words = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const kindSet = filters.kinds.length ? new Set(filters.kinds) : null;
  const colorSet = filters.colors.length ? new Set(filters.colors.map((c) => c.toUpperCase())) : null;
  const tagSet = filters.tags.length ? new Set(filters.tags.map((t) => t.toLowerCase())) : null;
  const authorSet = filters.authors.length ? new Set(filters.authors) : null;

  // Normalise reversed ranges ("from 5 to 2" still behaves predictably as 2..5).
  const lo = filters.pageFrom !== null && filters.pageTo !== null ? Math.min(filters.pageFrom, filters.pageTo) : filters.pageFrom;
  const hi = filters.pageFrom !== null && filters.pageTo !== null ? Math.max(filters.pageFrom, filters.pageTo) : filters.pageTo;

  const matched = rows.filter((row) => {
    if (kindSet && !kindSet.has(row.kind)) return false;
    if (colorSet && !colorSet.has(row.color.toUpperCase())) return false;
    if (tagSet && !row.tags.some((t) => tagSet.has(t.toLowerCase()))) return false;
    if (authorSet && !authorSet.has(row.user.id)) return false;
    const page = row.page_index + 1;
    if (lo !== null && page < lo) return false;
    if (hi !== null && page > hi) return false;
    if (words.length) {
      const haystack = [
        row.text,
        row.comment,
        row.tags.join(" "),
        authorName(row.user),
        KIND_LABEL[row.kind],
        meaningOf(row.color) ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!words.every((w) => haystack.includes(w))) return false;
    }
    return true;
  });

  return sortAnnotations(matched, filters.sort);
}

export interface FacetCounts {
  kinds: Map<AnnotationKind, number>;
  colors: Map<string, number>;
  tags: { name: string; count: number }[];
  authors: { user: AnnotationAuthor; count: number }[];
}

/** Count how many annotations carry each kind, colour, tag and author across the document. */
export function countFacets(rows: readonly AnnotationRow[]): FacetCounts {
  const kinds = new Map<AnnotationKind, number>();
  const colors = new Map<string, number>();
  const tagCounts = new Map<string, { name: string; count: number }>();
  const authorCounts = new Map<number, { user: AnnotationAuthor; count: number }>();

  for (const row of rows) {
    kinds.set(row.kind, (kinds.get(row.kind) ?? 0) + 1);
    const hex = row.color.toUpperCase();
    colors.set(hex, (colors.get(hex) ?? 0) + 1);
    for (const tag of row.tags) {
      const key = tag.toLowerCase();
      const entry = tagCounts.get(key);
      if (entry) entry.count += 1;
      else tagCounts.set(key, { name: tag, count: 1 });
    }
    const existing = authorCounts.get(row.user.id);
    if (existing) existing.count += 1;
    else authorCounts.set(row.user.id, { user: row.user, count: 1 });
  }

  const tags = [...tagCounts.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const authors = [...authorCounts.values()].sort((a, b) =>
    authorName(a.user).toLowerCase().localeCompare(authorName(b.user).toLowerCase()),
  );
  return { kinds, colors, tags, authors };
}

/**
 * Pick the next (`dir = 1`) or previous (`dir = -1`) annotation for `[` / `]`.
 * Wraps around when stepping from a known annotation; otherwise starts from the current page.
 */
export function stepAnnotation(
  ordered: readonly AnnotationRow[],
  currentClientId: string | null,
  currentPageIndex: number,
  dir: 1 | -1,
): AnnotationRow | null {
  if (!ordered.length) return null;
  if (currentClientId) {
    const idx = ordered.findIndex((r) => r.client_id === currentClientId);
    if (idx !== -1) {
      return ordered[(idx + dir + ordered.length) % ordered.length];
    }
  }
  if (dir === 1) {
    return ordered.find((r) => r.page_index >= currentPageIndex) ?? ordered[0];
  }
  for (let i = ordered.length - 1; i >= 0; i--) {
    if (ordered[i].page_index <= currentPageIndex) return ordered[i];
  }
  return ordered[ordered.length - 1];
}

/** Merge added tags into a row's tags without duplicates (case-insensitive), capped at 20. */
export function addTagsToList(existing: readonly string[], toAdd: readonly string[], maxTags = 20): string[] {
  const out = [...existing];
  const seen = new Set(existing.map((t) => t.toLowerCase()));
  for (const raw of toAdd) {
    const clean = raw.split(/\s+/).filter(Boolean).join(" ").slice(0, 50);
    if (!clean || seen.has(clean.toLowerCase()) || out.length >= maxTags) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out;
}

/** Remove tags (case-insensitive) from a row's tags. */
export function removeTagsFromList(existing: readonly string[], toRemove: readonly string[]): string[] {
  const drop = new Set(toRemove.map((t) => t.toLowerCase()));
  return existing.filter((t) => !drop.has(t.toLowerCase()));
}

/** Format one or more annotations as clean Markdown (for multi-select "Copy as Markdown"). */
export function formatAnnotationsMarkdown(
  rows: readonly AnnotationRow[],
  opts: { title?: string; meaningOf?: (color: string) => string | null } = {},
): string {
  const meaningOf = opts.meaningOf ?? (() => null);
  const blocks = rows.map((row) => {
    const parts: string[] = [];
    const page = row.page_index + 1;
    const meaning = meaningOf(row.color);
    const kindText = meaning ? `${KIND_LABEL[row.kind]} (${meaning})` : KIND_LABEL[row.kind];
    const quote = isTextMarkup(row.kind) ? row.text.trim() : "";
    const comment = row.comment.trim();

    if (quote) {
      parts.push(
        quote
          .split(/\r?\n/)
          .map((line) => `> ${line}`)
          .join("\n"),
      );
    }
    if (comment) {
      parts.push(comment);
    } else if (!quote) {
      parts.push(`*(${KIND_LABEL[row.kind]} on p. ${page})*`);
    }

    const meta: string[] = [kindText, `p. ${page}`, authorName(row.user)];
    if (row.tags.length) {
      meta.push(row.tags.map((t) => `#${t.replace(/\s+/g, "-")}`).join(" "));
    }
    parts.push(`*${meta.join(" · ")}*`);
    return parts.join("\n\n");
  });

  const body = blocks.join("\n\n---\n\n");
  if (opts.title && blocks.length > 0) {
    return `## ${opts.title}\n\n${body}`;
  }
  return body;
}
