/**
 * Pure, React-free data model and search/sort/tree helpers over `/api/v1/library/index/`.
 * Everything here is deterministic and 100% unit-tested in `libraryIndex.test.ts`.
 */
import type { IndexDocument, IndexFolder, IndexWebClip, LibraryIndex } from "../../lib/api";

export const RECENT_DAYS = 30;
export const RECENT_LIMIT = 50;
export const READING_LIMIT = 30;
export const STUCK_PROCESSING_MS = 15 * 60 * 1000;

export type LibraryTypeFilter = "all" | "papers" | "articles";

export type LibraryRouteKind =
  | "library"
  | "folder"
  | "shared"
  | "recent"
  | "reading"
  | "attention";

export type LibraryRoute =
  | { kind: "library" }
  | { kind: "folder"; folderId: number }
  | { kind: "shared" }
  | { kind: "recent" }
  | { kind: "reading" }
  | { kind: "attention" };

export function parseLibraryRoute(pathname: string, folderIdParam?: string): LibraryRoute {
  const normalized = pathname.replace(/\/+$/, "") || "/library";
  if (folderIdParam !== undefined) {
    const id = Number(folderIdParam);
    if (Number.isInteger(id) && id > 0) return { kind: "folder", folderId: id };
  }
  const folderMatch = /^\/library\/f\/(\d+)$/.exec(normalized);
  if (folderMatch) {
    const id = Number(folderMatch[1]);
    if (Number.isInteger(id) && id > 0) return { kind: "folder", folderId: id };
  }
  switch (normalized) {
    case "/library/shared":
      return { kind: "shared" };
    case "/library/recent":
      return { kind: "recent" };
    case "/library/reading":
      return { kind: "reading" };
    case "/library/attention":
      return { kind: "attention" };
    default:
      return { kind: "library" };
  }
}

export function libraryRoutePath(route: LibraryRoute): string {
  switch (route.kind) {
    case "library":
      return "/library";
    case "folder":
      return `/library/f/${route.folderId}`;
    case "shared":
      return "/library/shared";
    case "recent":
      return "/library/recent";
    case "reading":
      return "/library/reading";
    case "attention":
      return "/library/attention";
  }
}

export function libraryRouteLabel(route: LibraryRoute): string {
  switch (route.kind) {
    case "library":
    case "folder":
      return "My Library";
    case "shared":
      return "Shared with me";
    case "recent":
      return "Recently added";
    case "reading":
      return "Continue reading";
    case "attention":
      return "Needs attention";
  }
}

export type LibrarySort =
  | "-added"
  | "added"
  | "title"
  | "-title"
  | "author"
  | "-author"
  | "year"
  | "-year"
  | "-read";

export const VALID_LIBRARY_SORTS: readonly LibrarySort[] = [
  "-added",
  "added",
  "title",
  "-title",
  "author",
  "-author",
  "year",
  "-year",
  "-read",
] as const;

export function parseLibrarySort(
  raw: string | null | undefined,
  fallback: LibrarySort = "-added",
): LibrarySort {
  if (raw && (VALID_LIBRARY_SORTS as readonly string[]).includes(raw)) {
    return raw as LibrarySort;
  }
  return fallback;
}

export function displayTitle(doc: Pick<IndexDocument, "title" | "extracted_title">): string {
  const extracted = (doc.extracted_title || "").trim();
  return extracted || (doc.title || "").trim();
}

export function clipDisplayTitle(clip: Pick<IndexWebClip, "title" | "domain">): string {
  return (clip.title || "").trim() || (clip.domain || "").trim() || "Untitled article";
}

export function clipPublishedYear(clip: Pick<IndexWebClip, "published_date">): number | null {
  const match = /\b(\d{4})\b/.exec(clip.published_date || "");
  return match ? Number(match[1]) : null;
}

export function isClipNeedsAttention(
  clip: Pick<IndexWebClip, "my_role" | "processing_status">,
): boolean {
  return clip.my_role === "owner" && clip.processing_status === "failed";
}

export function isOwnedFolder(folder: Pick<IndexFolder, "my_role">): boolean {
  return folder.my_role === "owner";
}

export function isOwnedDocument(doc: Pick<IndexDocument, "my_role">): boolean {
  return doc.my_role === "owner";
}

/** True when a non-terminal document has not updated in > 15 minutes. */
export function isStuckProcessing(
  doc: Pick<IndexDocument, "processing_status" | "updated_at">,
  nowMs = Date.now(),
): boolean {
  if (doc.processing_status === "completed" || doc.processing_status === "failed") {
    return false;
  }
  const updatedMs = Date.parse(doc.updated_at);
  if (!Number.isFinite(updatedMs)) return false;
  return nowMs - updatedMs > STUCK_PROCESSING_MS;
}

/** True when an owned paper belongs in the "Needs attention" smart view. */
export function isNeedsAttention(
  doc: Pick<IndexDocument, "my_role" | "processing_status" | "ai_skipped" | "updated_at">,
  nowMs = Date.now(),
): boolean {
  if (doc.my_role !== "owner") return false;
  if (doc.processing_status === "failed") return true;
  if (doc.processing_status === "completed" && doc.ai_skipped) return true;
  return isStuckProcessing(doc, nowMs);
}

/**
 * True when a paper has a saved reading position past page 1 (on multi-page papers)
 * and has not reached the final page. Shared by both `/library/reading` and the root strip.
 */
export function isInProgressReading(
  doc: Pick<IndexDocument, "last_read_at" | "last_read_page" | "page_count">,
): boolean {
  if (!doc.last_read_at) return false;
  if (doc.page_count > 1 && (doc.last_read_page ?? 1) <= 1) return false;
  if (doc.page_count > 0 && doc.last_read_page !== null && doc.last_read_page >= doc.page_count) {
    return false;
  }
  return true;
}

/* ---------------- Folder trees & ancestors ---------------- */

export interface IndexFolderNode {
  folder: IndexFolder;
  children: IndexFolderNode[];
  /** Number of documents directly inside this folder. */
  directDocCount: number;
  /** Number of documents in this folder and all descendant folders. */
  totalDocCount: number;
}

export interface FolderTrees {
  ownedRoots: IndexFolderNode[];
  sharedRoots: IndexFolderNode[];
  byId: Map<number, IndexFolder>;
  nodeById: Map<number, IndexFolderNode>;
  /** Returns `folderId` itself plus every descendant folder ID. */
  descendantFolderIds: (folderId: number) => Set<number>;
  ownedDocCount: number;
  sharedDocCount: number;
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
}

export function buildFolderTrees(
  folders: readonly IndexFolder[],
  documents: readonly IndexDocument[] = [],
  webClips: readonly IndexWebClip[] = [],
): FolderTrees {
  const byId = new Map<number, IndexFolder>();
  for (const f of folders) byId.set(f.id, f);

  const directCounts = new Map<number, number>();
  let ownedDocCount = 0;
  let sharedDocCount = 0;
  for (const d of documents) {
    if (d.my_role === "owner") ownedDocCount += 1;
    else sharedDocCount += 1;
    if (d.folder !== null) {
      directCounts.set(d.folder, (directCounts.get(d.folder) ?? 0) + 1);
    }
  }
  for (const c of webClips) {
    if (c.my_role === "owner") ownedDocCount += 1;
    else sharedDocCount += 1;
    if (c.folder !== null) {
      directCounts.set(c.folder, (directCounts.get(c.folder) ?? 0) + 1);
    }
  }

  const childrenMap = new Map<number, IndexFolder[]>();
  const ownedRootFolders: IndexFolder[] = [];
  const sharedRootFolders: IndexFolder[] = [];

  for (const f of folders) {
    const parent = f.parent !== null ? byId.get(f.parent) : undefined;
    // Keep owned and shared trees cleanly partitioned even if data ever crossed.
    const samePartition = parent !== undefined && isOwnedFolder(parent) === isOwnedFolder(f);
    if (parent && samePartition) {
      const list = childrenMap.get(parent.id);
      if (list) list.push(f);
      else childrenMap.set(parent.id, [f]);
    } else if (isOwnedFolder(f)) {
      ownedRootFolders.push(f);
    } else {
      sharedRootFolders.push(f);
    }
  }

  const nodeById = new Map<number, IndexFolderNode>();

  const buildNode = (folder: IndexFolder, trail: Set<number>): IndexFolderNode => {
    const rawChildren = childrenMap.get(folder.id) ?? [];
    const sortedChildren = [...rawChildren].sort((a, b) => compareNames(a.name, b.name));
    const childNodes: IndexFolderNode[] = [];
    const directDocCount = directCounts.get(folder.id) ?? 0;
    let totalDocCount = directDocCount;

    trail.add(folder.id);
    for (const child of sortedChildren) {
      if (trail.has(child.id)) continue;
      const childNode = buildNode(child, trail);
      childNodes.push(childNode);
      totalDocCount += childNode.totalDocCount;
    }
    trail.delete(folder.id);

    const node: IndexFolderNode = {
      folder,
      children: childNodes,
      directDocCount,
      totalDocCount,
    };
    nodeById.set(folder.id, node);
    return node;
  };

  const ownedRoots = [...ownedRootFolders]
    .sort((a, b) => compareNames(a.name, b.name))
    .map((f) => buildNode(f, new Set()));

  const sharedRoots = [...sharedRootFolders]
    .sort((a, b) => compareNames(a.name, b.name))
    .map((f) => buildNode(f, new Set()));

  const descendantFolderIds = (folderId: number): Set<number> => {
    const result = new Set<number>();
    const start = nodeById.get(folderId);
    if (!start) return result;
    const stack: IndexFolderNode[] = [start];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (result.has(cur.folder.id)) continue;
      result.add(cur.folder.id);
      for (const child of cur.children) stack.push(child);
    }
    return result;
  };

  return {
    ownedRoots,
    sharedRoots,
    byId,
    nodeById,
    descendantFolderIds,
    ownedDocCount,
    sharedDocCount,
  };
}

/** Root-to-target ancestor chain `[ancestor1, ..., target]` for a folder ID. */
export function folderAncestors(
  folderId: number | null,
  byId: ReadonlyMap<number, IndexFolder>,
): IndexFolder[] {
  if (folderId === null) return [];
  const chain: IndexFolder[] = [];
  const seen = new Set<number>();
  let cur: number | null = folderId;
  while (cur !== null && !seen.has(cur)) {
    const folder = byId.get(cur);
    if (!folder) break;
    seen.add(cur);
    chain.push(folder);
    cur = folder.parent;
  }
  chain.reverse();
  return chain;
}

/** Human-readable path like `"Thesis / Chapter 1"`, or `fallback` when at root. */
export function folderPathLabel(
  folderId: number | null,
  byId: ReadonlyMap<number, IndexFolder>,
  fallback = "",
): string {
  const chain = folderAncestors(folderId, byId);
  if (chain.length === 0) return fallback;
  return chain.map((f) => f.name).join(" / ");
}

/* ---------------- Sorting ---------------- */

function ts(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareDocsByAddedDesc(a: IndexDocument, b: IndexDocument): number {
  const diff = ts(b.created_at) - ts(a.created_at);
  if (diff !== 0) return diff;
  const titleDiff = compareNames(displayTitle(a), displayTitle(b));
  if (titleDiff !== 0) return titleDiff;
  return b.id - a.id;
}

export function sortRows(
  folders: readonly IndexFolder[],
  documents: readonly IndexDocument[],
  sort: LibrarySort,
): { folders: IndexFolder[]; documents: IndexDocument[] } {
  const sortedFolders = [...folders].sort((a, b) => {
    if (sort === "added") {
      const diff = ts(a.created_at) - ts(b.created_at);
      return diff !== 0 ? diff : compareNames(a.name, b.name);
    }
    if (sort === "-added") {
      const diff = ts(b.created_at) - ts(a.created_at);
      return diff !== 0 ? diff : compareNames(a.name, b.name);
    }
    if (sort === "-title") {
      return compareNames(b.name, a.name);
    }
    return compareNames(a.name, b.name);
  });

  const sortedDocs = [...documents].sort((a, b) => {
    switch (sort) {
      case "added": {
        const diff = ts(a.created_at) - ts(b.created_at);
        return diff !== 0 ? diff : compareNames(displayTitle(a), displayTitle(b));
      }
      case "-added":
        return compareDocsByAddedDesc(a, b);
      case "title":
        return compareNames(displayTitle(a), displayTitle(b)) || a.id - b.id;
      case "-title":
        return compareNames(displayTitle(b), displayTitle(a)) || b.id - a.id;
      case "author":
      case "-author": {
        const aAuth = (a.author || "").trim();
        const bAuth = (b.author || "").trim();
        if (!aAuth && !bAuth) return compareNames(displayTitle(a), displayTitle(b));
        // Always push missing authors to the bottom regardless of asc/desc.
        if (!aAuth) return 1;
        if (!bAuth) return -1;
        const cmp = compareNames(aAuth, bAuth);
        if (cmp !== 0) return sort === "author" ? cmp : -cmp;
        return compareNames(displayTitle(a), displayTitle(b));
      }
      case "year":
      case "-year": {
        const aYear = a.publication_year;
        const bYear = b.publication_year;
        if (aYear === null && bYear === null) return compareNames(displayTitle(a), displayTitle(b));
        // Always push missing years to the bottom regardless of asc/desc.
        if (aYear === null) return 1;
        if (bYear === null) return -1;
        if (aYear !== bYear) return sort === "year" ? aYear - bYear : bYear - aYear;
        return compareNames(displayTitle(a), displayTitle(b));
      }
      case "-read": {
        const aRead = ts(a.last_read_at);
        const bRead = ts(b.last_read_at);
        if (aRead === 0 && bRead === 0) return compareDocsByAddedDesc(a, b);
        if (aRead === 0) return 1;
        if (bRead === 0) return -1;
        if (bRead !== aRead) return bRead - aRead;
        return compareDocsByAddedDesc(a, b);
      }
    }
  });

  return { folders: sortedFolders, documents: sortedDocs };
}

export type SortableContentRow =
  | { kind: "doc"; doc: IndexDocument }
  | { kind: "webclip"; clip: IndexWebClip };

function rowCreatedTs(row: SortableContentRow): number {
  return ts(row.kind === "doc" ? row.doc.created_at : row.clip.created_at);
}

function rowTitleText(row: SortableContentRow): string {
  return row.kind === "doc" ? displayTitle(row.doc) : clipDisplayTitle(row.clip);
}

function rowAuthorText(row: SortableContentRow): string {
  return (row.kind === "doc" ? row.doc.author : row.clip.author || "").trim();
}

function rowYearVal(row: SortableContentRow): number | null {
  return row.kind === "doc" ? row.doc.publication_year : clipPublishedYear(row.clip);
}

function rowReadTs(row: SortableContentRow): number {
  return row.kind === "doc" ? ts(row.doc.last_read_at) : 0;
}

function rowIdNum(row: SortableContentRow): number {
  return row.kind === "doc" ? row.doc.id : row.clip.id;
}

function compareContentByAddedDesc(a: SortableContentRow, b: SortableContentRow): number {
  const diff = rowCreatedTs(b) - rowCreatedTs(a);
  if (diff !== 0) return diff;
  const titleDiff = compareNames(rowTitleText(a), rowTitleText(b));
  if (titleDiff !== 0) return titleDiff;
  return rowIdNum(b) - rowIdNum(a);
}

/** Sort papers and articles together in a unified list according to `sort`. */
export function sortContentRows(
  documents: readonly IndexDocument[],
  webClips: readonly IndexWebClip[],
  sort: LibrarySort,
): SortableContentRow[] {
  const combined: SortableContentRow[] = [
    ...documents.map((doc): SortableContentRow => ({ kind: "doc", doc })),
    ...webClips.map((clip): SortableContentRow => ({ kind: "webclip", clip })),
  ];

  return combined.sort((a, b) => {
    switch (sort) {
      case "added": {
        const diff = rowCreatedTs(a) - rowCreatedTs(b);
        return diff !== 0 ? diff : compareNames(rowTitleText(a), rowTitleText(b));
      }
      case "-added":
        return compareContentByAddedDesc(a, b);
      case "title":
        return compareNames(rowTitleText(a), rowTitleText(b)) || rowIdNum(a) - rowIdNum(b);
      case "-title":
        return compareNames(rowTitleText(b), rowTitleText(a)) || rowIdNum(b) - rowIdNum(a);
      case "author":
      case "-author": {
        const aAuth = rowAuthorText(a);
        const bAuth = rowAuthorText(b);
        if (!aAuth && !bAuth) return compareNames(rowTitleText(a), rowTitleText(b));
        if (!aAuth) return 1;
        if (!bAuth) return -1;
        const cmp = compareNames(aAuth, bAuth);
        if (cmp !== 0) return sort === "author" ? cmp : -cmp;
        return compareNames(rowTitleText(a), rowTitleText(b));
      }
      case "year":
      case "-year": {
        const aYear = rowYearVal(a);
        const bYear = rowYearVal(b);
        if (aYear === null && bYear === null) return compareNames(rowTitleText(a), rowTitleText(b));
        if (aYear === null) return 1;
        if (bYear === null) return -1;
        if (aYear !== bYear) return sort === "year" ? aYear - bYear : bYear - aYear;
        return compareNames(rowTitleText(a), rowTitleText(b));
      }
      case "-read": {
        const aRead = rowReadTs(a);
        const bRead = rowReadTs(b);
        if (aRead === 0 && bRead === 0) return compareContentByAddedDesc(a, b);
        if (aRead === 0) return 1;
        if (bRead === 0) return -1;
        if (bRead !== aRead) return bRead - aRead;
        return compareContentByAddedDesc(a, b);
      }
    }
  });
}

/* ---------------- Route view selection ---------------- */

export interface SelectViewOptions {
  includeSubfolders?: boolean;
  nowMs?: number;
  trees?: FolderTrees;
}

export function selectViewItems(
  index: LibraryIndex,
  route: LibraryRoute,
  opts: SelectViewOptions = {},
): { folders: IndexFolder[]; documents: IndexDocument[]; webClips: IndexWebClip[] } {
  const nowMs = opts.nowMs ?? Date.now();
  const includeSubfolders = Boolean(opts.includeSubfolders);
  const allClips = index.web_clips ?? [];

  switch (route.kind) {
    case "library": {
      if (includeSubfolders) {
        return {
          folders: [],
          documents: index.documents.filter((d) => d.my_role === "owner"),
          webClips: allClips.filter((c) => c.my_role === "owner"),
        };
      }
      return {
        folders: index.folders.filter((f) => f.my_role === "owner" && f.parent === null),
        documents: index.documents.filter((d) => d.my_role === "owner" && d.folder === null),
        webClips: allClips.filter((c) => c.my_role === "owner" && c.folder === null),
      };
    }

    case "folder": {
      const trees = opts.trees ?? buildFolderTrees(index.folders, index.documents, allClips);
      if (!trees.byId.has(route.folderId)) {
        return { folders: [], documents: [], webClips: [] };
      }
      if (includeSubfolders) {
        const scope = trees.descendantFolderIds(route.folderId);
        return {
          folders: [],
          documents: index.documents.filter((d) => d.folder !== null && scope.has(d.folder)),
          webClips: allClips.filter((c) => c.folder !== null && scope.has(c.folder)),
        };
      }
      return {
        folders: index.folders.filter((f) => f.parent === route.folderId),
        documents: index.documents.filter((d) => d.folder === route.folderId),
        webClips: allClips.filter((c) => c.folder === route.folderId),
      };
    }

    case "shared":
      return {
        folders: index.folders.filter((f) => f.my_role !== "owner" && f.parent === null),
        documents: index.documents.filter((d) => d.my_role !== "owner" && d.folder === null),
        webClips: allClips.filter((c) => c.my_role !== "owner" && c.folder === null),
      };

    case "recent": {
      const cutoff = nowMs - RECENT_DAYS * 86_400_000;
      const recentCombined = sortContentRows(
        index.documents.filter((d) => ts(d.created_at) >= cutoff),
        allClips.filter((c) => ts(c.created_at) >= cutoff),
        "-added",
      ).slice(0, RECENT_LIMIT);
      const recentDocs: IndexDocument[] = [];
      const recentClips: IndexWebClip[] = [];
      for (const item of recentCombined) {
        if (item.kind === "doc") recentDocs.push(item.doc);
        else recentClips.push(item.clip);
      }
      return { folders: [], documents: recentDocs, webClips: recentClips };
    }

    case "reading": {
      const readingDocs = sortRows(
        [],
        index.documents.filter(isInProgressReading),
        "-read",
      ).documents.slice(0, READING_LIMIT);
      return { folders: [], documents: readingDocs, webClips: [] };
    }

    case "attention": {
      const attentionDocs = index.documents
        .filter((d) => isNeedsAttention(d, nowMs))
        .sort(compareDocsByAddedDesc);
      const attentionClips = allClips
        .filter((c) => isClipNeedsAttention(c))
        .sort((a, b) => ts(b.created_at) - ts(a.created_at));
      return { folders: [], documents: attentionDocs, webClips: attentionClips };
    }
  }
}

/** Convenience selector for the root Continue Reading strip (up to `limit` items + total count). */
export function selectContinueReading(
  index: LibraryIndex,
  limit = 3,
): { items: IndexDocument[]; total: number } {
  const all = sortRows([], index.documents.filter(isInProgressReading), "-read").documents;
  return { items: all.slice(0, limit), total: all.length };
}

/* ---------------- Accent-folding search & highlight spans ---------------- */

/** `[start, end)` character offsets in the original (unfolded) string. */
export type HighlightRange = readonly [number, number];

interface FoldedText {
  folded: string;
  /** Original string start index (inclusive) for each code unit in `folded`. */
  origStart: number[];
  /** Original string end index (exclusive) for each code unit in `folded`. */
  origEnd: number[];
}

const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const SINGLE_COMBINING_RE = /^[\u0300-\u036f]$/;

/** Normalize to lowercase ASCII-folded base characters while preserving exact original offsets. */
function foldWithMap(input: string): FoldedText {
  let folded = "";
  const origStart: number[] = [];
  const origEnd: number[] = [];

  for (let i = 0; i < input.length; ) {
    const cp = input.codePointAt(i)!;
    const len = cp > 0xffff ? 2 : 1;
    const ch = input.slice(i, i + len);

    if (SINGLE_COMBINING_RE.test(ch)) {
      // Extend the previous base character's span to include its combining mark in the original string.
      if (origEnd.length > 0) {
        origEnd[origEnd.length - 1] = i + len;
      }
      i += len;
      continue;
    }

    const stripped = ch.normalize("NFD").replace(COMBINING_MARKS_RE, "").toLowerCase();
    for (let j = 0; j < stripped.length; j += 1) {
      folded += stripped[j];
      origStart.push(i);
      origEnd.push(i + len);
    }
    i += len;
  }

  return { folded, origStart, origEnd };
}

export function foldForSearch(input: string): string {
  return input.normalize("NFD").replace(COMBINING_MARKS_RE, "").toLowerCase();
}

export function tokenizeQuery(query: string): string[] {
  return foldForSearch(query)
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

function mergeRanges(ranges: Array<[number, number]>): HighlightRange[] {
  if (ranges.length === 0) return [];
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [ranges[0]];
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = merged[merged.length - 1];
    const cur = ranges[i];
    if (cur[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  return merged;
}

/** Find merged `[start, end)` highlight spans in `text` for every occurrence of `tokens`. */
export function findHighlightRanges(text: string, tokens: readonly string[]): HighlightRange[] {
  if (!text || tokens.length === 0) return [];
  const { folded, origStart, origEnd } = foldWithMap(text);
  if (!folded) return [];

  const raw: Array<[number, number]> = [];
  for (const token of tokens) {
    if (!token) continue;
    let pos = 0;
    while (pos <= folded.length - token.length) {
      const idx = folded.indexOf(token, pos);
      if (idx === -1) break;
      const endIdx = idx + token.length - 1;
      raw.push([origStart[idx], origEnd[endIdx]]);
      pos = idx + token.length;
    }
  }
  return mergeRanges(raw);
}

function isWordBoundary(ch: string | undefined): boolean {
  if (ch === undefined) return true;
  return !/[a-z0-9]/.test(ch);
}

function hasWordPrefixMatch(folded: string, token: string): boolean {
  let pos = 0;
  while (pos <= folded.length - token.length) {
    const idx = folded.indexOf(token, pos);
    if (idx === -1) return false;
    if (idx === 0 || isWordBoundary(folded[idx - 1])) return true;
    pos = idx + 1;
  }
  return false;
}

export interface SearchFolderMatch {
  folder: IndexFolder;
  rank: number;
  nameRanges: HighlightRange[];
}

export interface SearchDocumentMatch {
  doc: IndexDocument;
  rank: number;
  titleRanges: HighlightRange[];
  authorRanges: HighlightRange[];
}

export interface SearchWebClipMatch {
  clip: IndexWebClip;
  rank: number;
  titleRanges: HighlightRange[];
  authorRanges: HighlightRange[];
}

export interface SearchIndexResult {
  query: string;
  tokens: string[];
  folders: SearchFolderMatch[];
  documents: SearchDocumentMatch[];
  webClips: SearchWebClipMatch[];
}

/**
 * Instant client-side search over the entire `LibraryIndex` (or a folder subtree when
 * `scopeFolderIds` is supplied).
 *
 * - NFD accent-folding, case-insensitive, multi-word AND across all searchable fields.
 * - Ranked: 0 = title-prefix, 1 = title-word-prefix (every token starts a word in title),
 *   2 = title-contains (every token in title), 3 = metadata match; tie-break `-added`.
 * - When `scopeFolderIds` is `descendantFolderIds(folderId)`, matches papers & articles in that
 *   folder or its descendants, and subfolders strictly inside that folder.
 */
export function searchIndex(
  index: LibraryIndex,
  query: string,
  scopeFolderIds?: ReadonlySet<number> | null,
): SearchIndexResult {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) {
    return { query, tokens: [], folders: [], documents: [], webClips: [] };
  }
  const normalizedPhrase = tokens.join(" ");

  const matchedFolders: SearchFolderMatch[] = [];
  for (const folder of index.folders) {
    if (scopeFolderIds) {
      // Strictly inside the scoped folder subtree (exclude the scope folder itself).
      if (folder.parent === null || !scopeFolderIds.has(folder.parent)) continue;
    }
    const foldedName = foldForSearch(folder.name);
    if (!tokens.every((t) => foldedName.includes(t))) continue;

    let rank = 2;
    if (foldedName.startsWith(normalizedPhrase)) rank = 0;
    else if (tokens.every((t) => hasWordPrefixMatch(foldedName, t))) rank = 1;

    matchedFolders.push({
      folder,
      rank,
      nameRanges: findHighlightRanges(folder.name, tokens),
    });
  }

  matchedFolders.sort(
    (a, b) => a.rank - b.rank || compareNames(a.folder.name, b.folder.name),
  );

  const matchedDocs: SearchDocumentMatch[] = [];
  for (const doc of index.documents) {
    if (scopeFolderIds) {
      if (doc.folder === null || !scopeFolderIds.has(doc.folder)) continue;
    }

    const titleText = displayTitle(doc);
    const foldedTitle = foldForSearch(titleText);
    const foldedHaystack = [
      foldedTitle,
      foldForSearch(doc.title),
      foldForSearch(doc.author),
      foldForSearch(doc.journal),
      doc.publication_year !== null ? String(doc.publication_year) : "",
      foldForSearch(doc.doi),
    ].join(" ");

    if (!tokens.every((t) => foldedHaystack.includes(t))) continue;

    let rank = 3;
    if (foldedTitle.startsWith(normalizedPhrase)) {
      rank = 0;
    } else if (tokens.every((t) => hasWordPrefixMatch(foldedTitle, t))) {
      rank = 1;
    } else if (tokens.every((t) => foldedTitle.includes(t))) {
      rank = 2;
    }

    matchedDocs.push({
      doc,
      rank,
      titleRanges: findHighlightRanges(titleText, tokens),
      authorRanges: findHighlightRanges(doc.author, tokens),
    });
  }

  matchedDocs.sort((a, b) => a.rank - b.rank || compareDocsByAddedDesc(a.doc, b.doc));

  const matchedClips: SearchWebClipMatch[] = [];
  for (const clip of index.web_clips ?? []) {
    if (scopeFolderIds) {
      if (clip.folder === null || !scopeFolderIds.has(clip.folder)) continue;
    }

    const titleText = clipDisplayTitle(clip);
    const foldedTitle = foldForSearch(titleText);
    const foldedHaystack = [
      foldedTitle,
      foldForSearch(clip.author),
      foldForSearch(clip.site_name),
      foldForSearch(clip.domain),
      foldForSearch(clip.url),
      foldForSearch(clip.excerpt),
    ].join(" ");

    if (!tokens.every((t) => foldedHaystack.includes(t))) continue;

    let rank = 3;
    if (foldedTitle.startsWith(normalizedPhrase)) {
      rank = 0;
    } else if (tokens.every((t) => hasWordPrefixMatch(foldedTitle, t))) {
      rank = 1;
    } else if (tokens.every((t) => foldedTitle.includes(t))) {
      rank = 2;
    }

    matchedClips.push({
      clip,
      rank,
      titleRanges: findHighlightRanges(titleText, tokens),
      authorRanges: findHighlightRanges(clip.author, tokens),
    });
  }

  matchedClips.sort(
    (a, b) =>
      a.rank - b.rank ||
      ts(b.clip.created_at) - ts(a.clip.created_at) ||
      compareNames(clipDisplayTitle(a.clip), clipDisplayTitle(b.clip)),
  );

  return {
    query,
    tokens,
    folders: matchedFolders,
    documents: matchedDocs,
    webClips: matchedClips,
  };
}
